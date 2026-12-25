import type { CommitDeliveryResult } from "../repositories/match.repository";
import { formatSafeError } from "../utils/redact";
import { LocalOnlyLease, type SimulatorLease } from "./distributed-lease";

export const DEFAULT_SIMULATOR_INTERVAL_MS = 3_000;
export const MAX_SIMULATOR_BACKOFF_MS = 30_000;

export interface BallSimulatorOptions {
  matchId: string;
  intervalMs?: number;
  maxBackoffMs?: number;
  lease?: SimulatorLease;
  standbyRetryMs?: number;
  tickFn: (matchId: string) => Promise<CommitDeliveryResult>;
  onError?: (error: unknown, nextDelayMs: number) => void;
  onOwnershipLost?: (matchId: string) => void;
}

/**
 * Lease-aware, self-scheduling single-match ball simulator.
 * - Uses setTimeout chaining (not setInterval) so slow DB commits never overlap.
 * - If a distributed SimulatorLease is supplied:
 *   - Acquires ownership atomically before generating deliveries.
 *   - Renews lease every floor(ttlMs / 3) ms via compare-and-extend.
 *   - Immediately halts delivery generation if ownership is lost or expired.
 *   - Retries acquisition in standby mode so healthy nodes take over after leader crash.
 *   - Releases owned lease safely on graceful stop().
 *
 * PostgreSQL `SELECT ... FOR UPDATE` on `matches` remains the final fencing guarantee
 * for unique, monotonic delivery sequences during rare split-brain/GC-pause windows.
 */
export class BallSimulator {
  private readonly matchId: string;
  private readonly intervalMs: number;
  private readonly maxBackoffMs: number;
  private readonly lease: SimulatorLease;
  private readonly standbyRetryMs: number;
  private readonly tickFn: (matchId: string) => Promise<CommitDeliveryResult>;
  private readonly onError?: (error: unknown, nextDelayMs: number) => void;
  private readonly onOwnershipLost?: (matchId: string) => void;

  private running = false;
  private isLeader = false;
  private tickTimer: NodeJS.Timeout | null = null;
  private renewTimer: NodeJS.Timeout | null = null;
  private standbyTimer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;
  private consecutiveFailures = 0;

  constructor(options: BallSimulatorOptions) {
    this.matchId = options.matchId;
    this.intervalMs = options.intervalMs ?? DEFAULT_SIMULATOR_INTERVAL_MS;
    this.maxBackoffMs = options.maxBackoffMs ?? MAX_SIMULATOR_BACKOFF_MS;
    this.lease = options.lease ?? new LocalOnlyLease(options.matchId);
    this.standbyRetryMs =
      options.standbyRetryMs ??
      Math.max(500, Math.min(this.intervalMs, Math.floor(this.lease.ttlMs / 2)));
    this.tickFn = options.tickFn;
    this.onError = options.onError;
    this.onOwnershipLost = options.onOwnershipLost;
  }

  getMatchId(): string {
    return this.matchId;
  }

  getIntervalMs(): number {
    return this.intervalMs;
  }

  isRunning(): boolean {
    return this.running;
  }

  hasLeadership(): boolean {
    return this.isLeader && this.lease.isOwned();
  }

  start(): boolean {
    if (this.running) {
      return false;
    }
    this.running = true;
    this.consecutiveFailures = 0;
    void this.attemptLeadership();
    return true;
  }

  async stop(): Promise<void> {
    this.running = false;
    this.clearTimers();

    if (this.inFlight) {
      await this.inFlight;
    }

    if (this.isLeader) {
      this.isLeader = false;
      await this.lease.release();
    }
  }

  async tickOnce(): Promise<CommitDeliveryResult> {
    return this.tickFn(this.matchId);
  }

  private clearTimers(): void {
    if (this.tickTimer) {
      clearTimeout(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.renewTimer) {
      clearInterval(this.renewTimer);
      this.renewTimer = null;
    }
    if (this.standbyTimer) {
      clearTimeout(this.standbyTimer);
      this.standbyTimer = null;
    }
  }

  private scheduleStandbyRetry(): void {
    if (!this.running || this.isLeader || this.standbyTimer) return;
    this.standbyTimer = setTimeout(() => {
      this.standbyTimer = null;
      if (!this.running || this.isLeader) return;
      void this.attemptLeadership();
    }, this.standbyRetryMs);
    this.standbyTimer.unref?.();
  }

  private async attemptLeadership(): Promise<void> {
    if (!this.running || this.isLeader) return;
    const acquired = await this.lease.tryAcquire();
    if (!this.running) {
      if (acquired) await this.lease.release();
      return;
    }

    if (!acquired) {
      this.scheduleStandbyRetry();
      return;
    }

    this.isLeader = true;
    this.consecutiveFailures = 0;
    this.startRenewalLoop();
    this.scheduleNextTick(this.intervalMs);
  }

  private startRenewalLoop(): void {
    if (this.renewTimer) {
      clearInterval(this.renewTimer);
    }
    const renewEveryMs = Math.max(200, Math.floor(this.lease.ttlMs / 3));
    this.renewTimer = setInterval(() => {
      if (!this.running || !this.isLeader) return;
      void this.lease.renew().then((renewed) => {
        if (!renewed && !this.lease.isOwned()) {
          this.handleOwnershipLost();
        }
      });
    }, renewEveryMs);
    this.renewTimer.unref?.();
  }

  private handleOwnershipLost(): void {
    if (!this.isLeader) return;
    this.isLeader = false;
    this.clearTimers();
    this.onOwnershipLost?.(this.matchId);
    this.scheduleStandbyRetry();
  }

  private computeBackoffDelay(): number {
    const exponent = Math.min(this.consecutiveFailures, 5);
    return Math.min(this.intervalMs * Math.pow(2, exponent), this.maxBackoffMs);
  }

  private scheduleNextTick(delayMs: number): void {
    if (!this.running || !this.isLeader) return;
    if (this.tickTimer) {
      clearTimeout(this.tickTimer);
    }
    this.tickTimer = setTimeout(() => {
      this.tickTimer = null;
      if (!this.running || !this.isLeader) return;
      this.inFlight = this.runTick();
    }, delayMs);
    this.tickTimer.unref?.();
  }

  private async runTick(): Promise<void> {
    if (!this.lease.isOwned()) {
      this.handleOwnershipLost();
      return;
    }

    const startedAt = Date.now();
    try {
      const result = await this.tickFn(this.matchId);
      this.consecutiveFailures = 0;
      if (result.matchCompleted) {
        this.running = false;
        this.clearTimers();
        if (this.isLeader) {
          this.isLeader = false;
          await this.lease.release();
        }
        return;
      }
      // Subtract commit duration so normal ticks hold the configured interval cadence.
      const elapsedMs = Date.now() - startedAt;
      const nextDelayMs = Math.max(0, this.intervalMs - elapsedMs);
      this.scheduleNextTick(nextDelayMs);
    } catch (error) {
      this.consecutiveFailures += 1;
      const nextDelayMs = this.computeBackoffDelay();
      if (this.onError) {
        this.onError(error, nextDelayMs);
      } else {
        console.error(
          `[SIMULATOR:${this.matchId}] Tick failed (retry in ${nextDelayMs}ms):`,
          formatSafeError(error)
        );
      }
      this.scheduleNextTick(nextDelayMs);
    } finally {
      this.inFlight = null;
    }
  }
}

export class SimulatorManager {
  private readonly simulators = new Map<string, BallSimulator>();
  private tickFn: (matchId: string) => Promise<CommitDeliveryResult>;
  private leaseFactory?: (matchId: string) => SimulatorLease;

  constructor(
    tickFn: (matchId: string) => Promise<CommitDeliveryResult>,
    leaseFactory?: (matchId: string) => SimulatorLease
  ) {
    this.tickFn = tickFn;
    this.leaseFactory = leaseFactory;
  }

  setTickFn(fn: (matchId: string) => Promise<CommitDeliveryResult>): void {
    this.tickFn = fn;
  }

  setLeaseFactory(factory: (matchId: string) => SimulatorLease): void {
    this.leaseFactory = factory;
  }

  isRunning(matchId: string): boolean {
    return this.simulators.get(matchId)?.isRunning() ?? false;
  }

  hasLeadership(matchId: string): boolean {
    return this.simulators.get(matchId)?.hasLeadership() ?? false;
  }

  start(
    matchId: string,
    intervalMs: number = DEFAULT_SIMULATOR_INTERVAL_MS
  ): { started: boolean; alreadyRunning: boolean } {
    const existing = this.simulators.get(matchId);
    if (existing && existing.isRunning()) {
      return { started: false, alreadyRunning: true };
    }

    const simulator = new BallSimulator({
      matchId,
      intervalMs,
      lease: this.leaseFactory?.(matchId),
      tickFn: this.tickFn,
    });
    this.simulators.set(matchId, simulator);
    simulator.start();
    return { started: true, alreadyRunning: false };
  }

  async stop(matchId: string): Promise<{ stopped: boolean }> {
    const existing = this.simulators.get(matchId);
    if (!existing) {
      return { stopped: false };
    }
    await existing.stop();
    this.simulators.delete(matchId);
    return { stopped: true };
  }

  async tickOnce(matchId: string): Promise<CommitDeliveryResult> {
    return this.tickFn(matchId);
  }

  async stopAll(): Promise<void> {
    const active = [...this.simulators.values()];
    this.simulators.clear();
    await Promise.all(active.map((sim) => sim.stop()));
  }
}
