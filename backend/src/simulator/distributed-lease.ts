import crypto from "node:crypto";
import { formatSafeError } from "../utils/redact";

export const LEASE_KEY_PREFIX = "krikbuzz:sim-lease:";

export const RENEW_LEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
else
  return 0
end
`;

export const RELEASE_LEASE_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
else
  return 0
end
`;

export interface RedisLeaseClient {
  set(
    key: string,
    value: string,
    options: { NX: true; PX: number }
  ): Promise<string | null>;
  eval(
    script: string,
    options: { keys: string[]; arguments: string[] }
  ): Promise<number | string | null>;
}

/**
 * Abstraction for single-leader simulator ownership across multiple instances.
 */
export interface SimulatorLease {
  readonly key: string;
  readonly ttlMs: number;
  tryAcquire(): Promise<boolean>;
  renew(): Promise<boolean>;
  release(): Promise<boolean>;
  isOwned(): boolean;
}

/**
 * Redis-backed distributed lease using atomic SET NX PX acquisition and
 * Lua compare-and-renew / compare-and-release owner-token checks.
 *
 * Limitations:
 * - Protects against concurrent leaders under normal operation and fails over
 *   after ttlMs if the active leader crashes.
 * - Under an extreme network partition or >ttlMs GC pause, a brief overlap is
 *   possible until the stale owner checks its local lease deadline; PostgreSQL
 *   `SELECT ... FOR UPDATE` on `matches` remains the final sequence fencing guarantee.
 */
export class RedisDistributedLease implements SimulatorLease {
  public readonly key: string;
  public readonly ttlMs: number;
  private readonly client: RedisLeaseClient;
  private readonly ownerToken: string;
  private owned = false;
  private expiresAt = 0;

  constructor(options: {
    client: RedisLeaseClient;
    matchId: string;
    instanceId?: string;
    ttlMs?: number;
  }) {
    this.client = options.client;
    this.key = `${LEASE_KEY_PREFIX}${options.matchId}`;
    this.ttlMs = options.ttlMs ?? 15_000;
    const prefix = options.instanceId ?? "node";
    this.ownerToken = `${prefix}:${crypto.randomUUID()}`;
  }

  getOwnerToken(): string {
    return this.ownerToken;
  }

  isOwned(): boolean {
    if (!this.owned) return false;
    if (Date.now() >= this.expiresAt) {
      this.owned = false;
      this.expiresAt = 0;
      return false;
    }
    return true;
  }

  async tryAcquire(): Promise<boolean> {
    try {
      const result = await this.client.set(this.key, this.ownerToken, {
        NX: true,
        PX: this.ttlMs,
      });
      if (result === "OK") {
        this.owned = true;
        this.expiresAt = Date.now() + this.ttlMs;
        return true;
      }
      this.owned = false;
      this.expiresAt = 0;
      return false;
    } catch (error) {
      console.error(
        `[LEASE:${this.key}] Acquire failed:`,
        formatSafeError(error)
      );
      this.owned = false;
      this.expiresAt = 0;
      return false;
    }
  }

  async renew(): Promise<boolean> {
    if (!this.owned) return false;
    try {
      const result = await this.client.eval(RENEW_LEASE_LUA, {
        keys: [this.key],
        arguments: [this.ownerToken, String(this.ttlMs)],
      });
      const ok = Number(result) === 1;
      if (ok) {
        this.expiresAt = Date.now() + this.ttlMs;
        return true;
      }
      this.owned = false;
      this.expiresAt = 0;
      return false;
    } catch (error) {
      console.error(
        `[LEASE:${this.key}] Renew failed:`,
        formatSafeError(error)
      );
      // Treat failed renewal as lost ownership if the local deadline has expired.
      if (Date.now() >= this.expiresAt) {
        this.owned = false;
        this.expiresAt = 0;
      }
      return false;
    }
  }

  async release(): Promise<boolean> {
    const wasOwned = this.owned;
    this.owned = false;
    this.expiresAt = 0;
    if (!wasOwned) return false;

    try {
      const result = await this.client.eval(RELEASE_LEASE_LUA, {
        keys: [this.key],
        arguments: [this.ownerToken],
      });
      return Number(result) === 1;
    } catch (error) {
      console.error(
        `[LEASE:${this.key}] Release failed:`,
        formatSafeError(error)
      );
      return false;
    }
  }
}

/**
 * Single-instance development fallback lease.
 * Does NOT coordinate across multiple backend processes.
 */
export class LocalOnlyLease implements SimulatorLease {
  public readonly key: string;
  public readonly ttlMs: number;
  private owned = false;

  constructor(matchId: string, ttlMs = 15_000) {
    this.key = `${LEASE_KEY_PREFIX}${matchId}`;
    this.ttlMs = ttlMs;
  }

  isOwned(): boolean {
    return this.owned;
  }

  async tryAcquire(): Promise<boolean> {
    this.owned = true;
    return true;
  }

  async renew(): Promise<boolean> {
    return this.owned;
  }

  async release(): Promise<boolean> {
    const had = this.owned;
    this.owned = false;
    return had;
  }
}
