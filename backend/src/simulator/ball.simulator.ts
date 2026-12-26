import { performance } from "node:perf_hooks";
import type { CommitDeliveryResult } from "../repositories/match.repository";
import { formatSafeError } from "../utils/redact";
import { LocalOnlyLease, type SimulatorLease } from "./distributed-lease";

export const DEFAULT_SIMULATOR_INTERVAL_MS = 2_800;
export const MAX_SIMULATOR_BACKOFF_MS = 30_000;
export const SLOW_TICK_THRESHOLD_MS = 1_000;
export const TARGET_MAX_INTER_COMMIT_MS = 3_000;

export interface SimulatorTickMetrics {
  matchId: string;
  event: "tick_ok" | "tick_error";
  seq?: number;
  intervalMs: number;
  tickDurationMs: number;
  dbCommitMs?: number | null;
  dbLockMs?: number | null;
  dbCacheHit?: boolean;
  interCommitMs: number | null;
  withinTarget?: boolean | null;
  nextDelayMs: number;
  consecutiveFailures: number;
  errorName?: string;
  errorCode?: string;
}

export interface BallSimulatorOptions {
  matchId: string;
  intervalMs?: number;
  maxBackoffMs?: number;
  lease?: SimulatorLease;
  standbyRetryMs?: number;
  nowFn?: () => number;
  tickFn: (matchId: string) => Promise<CommitDeliveryResult>;
  onError?: (error: unknown, nextDelayMs: number) => void;
  onOwnershipLost?: (matchId: string) => void;
  onTickMetrics?: (metrics: SimulatorTickMetrics) => void;
}

function getSafeErrorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(code)) {
      return code;
    }
  }
  return undefined;
}

export function isSlowTickMetrics(metrics: SimulatorTickMetrics): boolean {
  return (
    metrics.tickDurationMs > SLOW_TICK_THRESHOLD_MS ||
    (metrics.interCommitMs !== null &&
      metrics.interCommitMs > TARGET_MAX_INTER_COMMIT_MS)
  );
}

/**
 * Default structured tick-metrics logger for live servers.
 * Emits one compact JSON line for normal `tick_ok` ticks; slow ticks and errors
 * are already emitted via console.warn inside BallSimulator to avoid duplicates.
 */
export function createSimulatorMetricsLogger(
  logFn: (tag: string, jsonPayload: string) => void = console.log
): (metrics: SimulatorTickMetrics) => void {
  return (metrics) => {
    if (metrics.event === "tick_error" || isSlowTickMetrics(metrics)) {
      return;
    }
    logFn("[SIM_TIMING]", JSON.stringify(metrics));
  };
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
  private readonly nowFn: () => number;
  private readonly tickFn: (matchId: string) => Promise<CommitDeliveryResult>;
  private readonly onError?: (error: unknown, nextDelayMs: number) => void;
  private readonly onOwnershipLost?: (matchId: string) => void;
  private readonly onTickMetrics?: (metrics: SimulatorTickMetrics) => void;

  private running = false;
  private isLeader = false;
  private tickTimer: NodeJS.Timeout | null = null;
  private renewTimer: NodeJS.Timeout | null = null;
  private standbyTimer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;
  private consecutiveFailures = 0;
  private nextTickTargetMs: number | null = null;
  private lastCommitFinishedMs: number | null = null;

  constructor(options: BallSimulatorOptions) {
    this.matchId = options.matchId;
    this.intervalMs = options.intervalMs ?? DEFAULT_SIMULATOR_INTERVAL_MS;
    this.maxBackoffMs = options.maxBackoffMs ?? MAX_SIMULATOR_BACKOFF_MS;
    this.lease = options.lease ?? new LocalOnlyLease(options.matchId);
    this.standbyRetryMs =
      options.standbyRetryMs ??
      Math.max(500, Math.min(this.intervalMs, Math.floor(this.lease.ttlMs / 2)));
    this.nowFn = options.nowFn ?? (() => performance.now());
    this.tickFn = options.tickFn;
    this.onError = options.onError;
    this.onOwnershipLost = options.onOwnershipLost;
    this.onTickMetrics = options.onTickMetrics;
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
    this.nextTickTargetMs = this.nowFn() + this.intervalMs;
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
    this.nextTickTargetMs = null;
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

    const startedAt = this.nowFn();
    try {
      const result = await this.tickFn(this.matchId);
      const finishedAt = this.nowFn();
      const tickDurationMs = Math.round(finishedAt - startedAt);
      const interCommitMs =
        this.lastCommitFinishedMs === null
          ? null
          : Math.round(finishedAt - this.lastCommitFinishedMs);
      this.lastCommitFinishedMs = finishedAt;
      this.consecutiveFailures = 0;

      const dbCommitMs = result.dbMetrics?.txMs ?? null;
      const dbLockMs = result.dbMetrics?.lockMs ?? null;
      const dbCacheHit = result.dbMetrics?.cacheHit;
      const withinTarget =
        interCommitMs === null
          ? null
          : interCommitMs <= TARGET_MAX_INTER_COMMIT_MS;

      if (result.matchCompleted) {
        const completedMetrics: SimulatorTickMetrics = {
          matchId: this.matchId,
          event: "tick_ok",
          seq: result.ballEvent.seq,
          intervalMs: this.intervalMs,
          tickDurationMs,
          ...(dbCommitMs !== null ? { dbCommitMs } : {}),
          ...(dbLockMs !== null ? { dbLockMs } : {}),
          ...(dbCacheHit !== undefined ? { dbCacheHit } : {}),
          interCommitMs,
          withinTarget,
          nextDelayMs: 0,
          consecutiveFailures: 0,
        };
        this.onTickMetrics?.(completedMetrics);
        if (isSlowTickMetrics(completedMetrics)) {
          console.warn("[SIM_TIMING]", JSON.stringify(completedMetrics));
        }
        this.running = false;
        this.nextTickTargetMs = null;
        this.clearTimers();
        if (this.isLeader) {
          this.isLeader = false;
          await this.lease.release();
        }
        return;
      }

      // Advance a monotonic target schedule so timer jitter and DB commit latency
      // do not drift away from the configured intervalMs (default 2800ms), while
      // clamping stalled ticks so we never burst-fire catch-up deliveries.
      const baseTarget = this.nextTickTargetMs ?? startedAt;
      const candidateTarget = baseTarget + this.intervalMs;
      let nextDelayMs: number;
      if (candidateTarget <= finishedAt) {
        this.nextTickTargetMs = finishedAt;
        nextDelayMs = 0;
      } else {
        this.nextTickTargetMs = candidateTarget;
        nextDelayMs = Math.max(0, Math.round(candidateTarget - finishedAt));
      }

      const metrics: SimulatorTickMetrics = {
        matchId: this.matchId,
        event: "tick_ok",
        seq: result.ballEvent.seq,
        intervalMs: this.intervalMs,
        tickDurationMs,
        ...(dbCommitMs !== null ? { dbCommitMs } : {}),
        ...(dbLockMs !== null ? { dbLockMs } : {}),
        ...(dbCacheHit !== undefined ? { dbCacheHit } : {}),
        interCommitMs,
        withinTarget,
        nextDelayMs,
        consecutiveFailures: 0,
      };
      this.onTickMetrics?.(metrics);

      if (isSlowTickMetrics(metrics)) {
        console.warn("[SIM_TIMING]", JSON.stringify(metrics));
      }

      this.scheduleNextTick(nextDelayMs);
    } catch (error) {
      const failedAt = this.nowFn();
      const tickDurationMs = Math.round(failedAt - startedAt);
      this.consecutiveFailures += 1;
      const nextDelayMs = this.computeBackoffDelay();
      this.nextTickTargetMs = failedAt + nextDelayMs;

      const metrics: SimulatorTickMetrics = {
        matchId: this.matchId,
        event: "tick_error",
        intervalMs: this.intervalMs,
        tickDurationMs,
        interCommitMs:
          this.lastCommitFinishedMs === null
            ? null
            : Math.round(failedAt - this.lastCommitFinishedMs),
        nextDelayMs,
        consecutiveFailures: this.consecutiveFailures,
        errorName: error instanceof Error ? error.name : "Error",
        errorCode: getSafeErrorCode(error),
      };
      this.onTickMetrics?.(metrics);

      if (this.onError) {
        this.onError(error, nextDelayMs);
      } else {
        console.warn(
          "[SIM_TIMING]",
          JSON.stringify({ ...metrics, message: formatSafeError(error) })
        );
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
  private onTickMetrics?: (metrics: SimulatorTickMetrics) => void;

  constructor(
    tickFn: (matchId: string) => Promise<CommitDeliveryResult>,
    leaseFactory?: (matchId: string) => SimulatorLease,
    onTickMetrics?: (metrics: SimulatorTickMetrics) => void
  ) {
    this.tickFn = tickFn;
    this.leaseFactory = leaseFactory;
    this.onTickMetrics = onTickMetrics;
  }

  setTickFn(fn: (matchId: string) => Promise<CommitDeliveryResult>): void {
    this.tickFn = fn;
  }

  setLeaseFactory(factory: (matchId: string) => SimulatorLease): void {
    this.leaseFactory = factory;
  }

  setOnTickMetrics(cb?: (metrics: SimulatorTickMetrics) => void): void {
    this.onTickMetrics = cb;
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
      onTickMetrics: this.onTickMetrics,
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
