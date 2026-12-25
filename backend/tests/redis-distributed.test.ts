import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";
import WebSocket from "ws";
import { DeliveryType } from "../src/generated/prisma/enums";
import { BallSimulator } from "../src/simulator/ball.simulator";
import {
  RedisDistributedLease,
  type RedisLeaseClient,
} from "../src/simulator/distributed-lease";
import { redactSecrets } from "../src/utils/redact";
import {
  createBallEvent,
  createWebSocketServer,
  parseRedisBusEnvelope,
  RedisMatchEventBus,
  type RedisPubSubClient,
  type WsBallEvent,
} from "../src/websocket";

function makeBall(matchId: string, seq: number): WsBallEvent {
  return createBallEvent({
    seq,
    matchId,
    inningsNumber: 1,
    overNumber: Math.floor((seq - 1) / 6) + 1,
    ballNumber: ((seq - 1) % 6) + 1,
    batter: "R. Sharma",
    nonStriker: "I. Kishan",
    bowler: "J. Hazlewood",
    runs: 1,
    extraRuns: 0,
    wickets: 0,
    deliveryType: DeliveryType.NORMAL,
    isLegal: true,
    wicketPlayer: null,
    dismissalType: null,
    timestamp: "2026-12-25T00:00:00.000Z",
  });
}

/**
 * Isolated in-memory broker faithfully modeling Redis Pub/Sub and SET NX PX + Lua leases
 * for multi-instance automated tests (no live redis-server daemon required).
 */
class FakeRedisBroker {
  private readonly channels = new Map<
    string,
    Set<(message: string, channel: string) => void>
  >();
  private readonly kv = new Map<string, { value: string; expiresAt: number }>();

  publisherDown = false;
  subscriberDown = false;

  createPubSubClient(): RedisPubSubClient {
    const localListeners = new Map<string, (message: string, channel: string) => void>();
    const errorListeners: Array<(...args: unknown[]) => void> = [];

    const client: RedisPubSubClient = {
      isOpen: false,
      isReady: false,
      connect: async () => {
        client.isOpen = true;
        client.isReady = true;
      },
      quit: async () => {
        client.isOpen = false;
        client.isReady = false;
        for (const [ch, fn] of localListeners) {
          this.channels.get(ch)?.delete(fn);
        }
        localListeners.clear();
      },
      on: (event, listener) => {
        if (event === "error") errorListeners.push(listener);
      },
      publish: async (channel, message) => {
        if (this.publisherDown) {
          throw new Error("Redis publisher unavailable: redis://user:topsecret@host:6379");
        }
        const subs = this.channels.get(channel);
        if (!subs) return 0;
        let delivered = 0;
        for (const fn of [...subs]) {
          fn(message, channel);
          delivered += 1;
        }
        return delivered;
      },
      subscribe: async (channel, listener) => {
        if (this.subscriberDown) {
          throw new Error("Redis subscriber unavailable");
        }
        let subs = this.channels.get(channel);
        if (!subs) {
          subs = new Set();
          this.channels.set(channel, subs);
        }
        localListeners.set(channel, listener);
        subs.add(listener);
      },
      unsubscribe: async (channel) => {
        const fn = localListeners.get(channel);
        if (!fn) return;
        this.channels.get(channel)?.delete(fn);
        localListeners.delete(channel);
      },
    };

    return client;
  }

  injectRawMessage(channel: string, raw: string): void {
    const subs = this.channels.get(channel);
    if (!subs) return;
    for (const fn of [...subs]) {
      fn(raw, channel);
    }
  }

  createLeaseClient(): RedisLeaseClient {
    return {
      set: async (key, value, options) => {
        this.pruneKey(key);
        if (options.NX && this.kv.has(key)) {
          return null;
        }
        this.kv.set(key, { value, expiresAt: Date.now() + options.PX });
        return "OK";
      },
      eval: async (script, options) => {
        const key = options.keys[0];
        const expectedOwner = options.arguments[0];
        this.pruneKey(key);
        const entry = this.kv.get(key);
        if (!entry || entry.value !== expectedOwner) {
          return 0;
        }
        if (script.includes("PEXPIRE")) {
          const ttlMs = Number(options.arguments[1]);
          entry.expiresAt = Date.now() + ttlMs;
          return 1;
        }
        if (script.includes("DEL")) {
          this.kv.delete(key);
          return 1;
        }
        return 0;
      },
    };
  }

  expireKey(key: string): void {
    this.kv.delete(key);
  }

  private pruneKey(key: string): void {
    const entry = this.kv.get(key);
    if (entry && Date.now() >= entry.expiresAt) {
      this.kv.delete(key);
    }
  }
}

describe("Redis Pub/Sub MatchEventBus & envelope validation", () => {
  it("redacts Redis, Postgres, and Bearer secrets from error strings", () => {
    const scrubbed = redactSecrets(
      "Failed redis://default:pw@redis.internal:6379 and postgresql://u:p@db/app Bearer abc.def.ghi"
    );
    assert.equal(scrubbed.includes("pw"), false);
    assert.equal(scrubbed.includes("u:p"), false);
    assert.equal(scrubbed.includes("abc.def.ghi"), false);
  });

  it("validates Redis envelope strictly and rejects malformed/spoofed payloads", () => {
    const valid = JSON.stringify({
      version: 1,
      originInstanceId: "inst-a",
      matchId: "demo",
      publishedAt: "2026-12-25T00:00:00.000Z",
      event: makeBall("demo", 1),
    });
    assert.ok(parseRedisBusEnvelope(valid, "krikbuzz:match:demo"));
    assert.equal(parseRedisBusEnvelope(valid, "krikbuzz:match:other"), null);
    assert.equal(parseRedisBusEnvelope("not-json"), null);
    assert.equal(
      parseRedisBusEnvelope(JSON.stringify({ version: 2, matchId: "demo" })),
      null
    );
  });

  it("fans out across two backend WS instances, suppresses self-echo, isolates matches, and replays across instances", async () => {
    const broker = new FakeRedisBroker();
    const errorsA: string[] = [];

    const busA = new RedisMatchEventBus({
      publisher: broker.createPubSubClient(),
      subscriber: broker.createPubSubClient(),
      instanceId: "instance-a",
      onError: (_scope, msg) => errorsA.push(msg),
    });
    const busB = new RedisMatchEventBus({
      publisher: broker.createPubSubClient(),
      subscriber: broker.createPubSubClient(),
      instanceId: "instance-b",
    });
    await busA.connect();
    await busB.connect();

    const sharedDbBalls: WsBallEvent[] = [];
    const fetchMissed = async (matchId: string, since: number) =>
      sharedDbBalls.filter((b) => b.matchId === matchId && b.seq > since);

    const serverA = http.createServer();
    const serverB = http.createServer();
    const wsA = createWebSocketServer(serverA, {
      eventBus: busA,
      fetchMissedBalls: fetchMissed,
    });
    const wsB = createWebSocketServer(serverB, {
      eventBus: busB,
      fetchMissedBalls: fetchMissed,
    });

    await Promise.all([
      new Promise<void>((resolve) => serverA.listen(0, "127.0.0.1", resolve)),
      new Promise<void>((resolve) => serverB.listen(0, "127.0.0.1", resolve)),
    ]);

    const portA = (serverA.address() as { port: number }).port;
    const portB = (serverB.address() as { port: number }).port;

    const clientA = new WebSocket(`ws://127.0.0.1:${portA}/ws?matchId=demo&since=0`);
    const clientB = new WebSocket(`ws://127.0.0.1:${portB}/ws?matchId=demo&since=0`);
    const clientOther = new WebSocket(
      `ws://127.0.0.1:${portB}/ws?matchId=other&since=0`
    );

    const seqsA: number[] = [];
    const seqsB: number[] = [];
    const seqsOther: number[] = [];

    const waitForAck = (ws: WebSocket, bucket: number[]) =>
      new Promise<void>((resolve) => {
        ws.on("message", (data) => {
          const parsed = JSON.parse(data.toString()) as { type: string; seq?: number };
          if (parsed.type === "connection:ack") resolve();
          if (parsed.type === "ball" && typeof parsed.seq === "number") {
            bucket.push(parsed.seq);
          }
        });
      });

    await Promise.all([
      waitForAck(clientA, seqsA),
      waitForAck(clientB, seqsB),
      waitForAck(clientOther, seqsOther),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 25));

    // Instance A commits and publishes balls 1 and 2.
    const ball1 = makeBall("demo", 1);
    const ball2 = makeBall("demo", 2);
    sharedDbBalls.push(ball1, ball2);
    await busA.publish("demo", ball1);
    await busA.publish("demo", ball2);

    // Inject corrupted message directly on Redis channel; must be dropped safely.
    broker.injectRawMessage("krikbuzz:match:demo", "{corrupted");

    await new Promise((resolve) => setTimeout(resolve, 40));

    // Zero self-echo duplicates on Instance A; Instance B receives both; other match isolated.
    assert.deepEqual(seqsA, [1, 2]);
    assert.deepEqual(seqsB, [1, 2]);
    assert.deepEqual(seqsOther, []);

    // Client B disconnects, ball 3 is published on Instance A, Client B reconnects with since=2.
    clientB.close();
    await new Promise((resolve) => setTimeout(resolve, 25));
    const ball3 = makeBall("demo", 3);
    sharedDbBalls.push(ball3);
    await busA.publish("demo", ball3);

    const clientBReconnect = new WebSocket(
      `ws://127.0.0.1:${portB}/ws?matchId=demo&since=2`
    );
    const replayedB: number[] = [];
    await new Promise<void>((resolve) => {
      clientBReconnect.on("message", (data) => {
        const parsed = JSON.parse(data.toString()) as { type: string; seq?: number };
        if (parsed.type === "ball" && typeof parsed.seq === "number") {
          replayedB.push(parsed.seq);
          resolve();
        }
      });
    });
    assert.deepEqual(replayedB, [3]);

    // Publisher outage throws and redacts credentials in error callback.
    broker.publisherDown = true;
    const ball4 = makeBall("demo", 4);
    await assert.rejects(() => busA.publish("demo", ball4));
    assert.equal(errorsA.some((m) => m.includes("topsecret")), false);
    assert.equal(errorsA.some((m) => m.includes("[REDACTED_REDIS_URL]")), true);

    // Publisher recovery succeeds.
    broker.publisherDown = false;
    sharedDbBalls.push(ball4);
    await busA.publish("demo", ball4);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.deepEqual(seqsA, [1, 2, 3, 4]);

    clientA.close();
    clientBReconnect.close();
    clientOther.close();
    await Promise.all([wsA.close(), wsB.close(), busA.close(), busB.close()]);
    await Promise.all([
      new Promise<void>((resolve, reject) =>
        serverA.close((e) => (e ? reject(e) : resolve()))
      ),
      new Promise<void>((resolve, reject) =>
        serverB.close((e) => (e ? reject(e) : resolve()))
      ),
    ]);
  });

  it("handles subscriber failure safely without crashing", async () => {
    const broker = new FakeRedisBroker();
    broker.subscriberDown = true;
    const errors: string[] = [];

    const bus = new RedisMatchEventBus({
      publisher: broker.createPubSubClient(),
      subscriber: broker.createPubSubClient(),
      instanceId: "inst-sub-fail",
      onError: (scope, msg) => errors.push(`${scope}:${msg}`),
    });
    bus.subscribe("demo", () => {});
    await new Promise((resolve) => setTimeout(resolve, 25));

    assert.equal(errors.some((e) => e.startsWith("subscriber:")), true);
    await bus.close();
  });
});

describe("Distributed simulator lease coordination", () => {
  it("allows only one leader, supports compare-and-renew/release, and enables failover on expiry", async () => {
    const broker = new FakeRedisBroker();
    const leaseA = new RedisDistributedLease({
      client: broker.createLeaseClient(),
      matchId: "demo",
      instanceId: "inst-a",
      ttlMs: 1000,
    });
    const leaseB = new RedisDistributedLease({
      client: broker.createLeaseClient(),
      matchId: "demo",
      instanceId: "inst-b",
      ttlMs: 1000,
    });

    assert.equal(await leaseA.tryAcquire(), true);
    assert.equal(await leaseB.tryAcquire(), false);
    assert.equal(await leaseA.renew(), true);

    // Simulate lease expiry and Instance B taking over.
    broker.expireKey(leaseA.key);
    assert.equal(await leaseB.tryAcquire(), true);

    // Stale Instance A cannot renew or release Instance B's lease.
    assert.equal(await leaseA.renew(), false);
    assert.equal(leaseA.isOwned(), false);
    assert.equal(await leaseA.release(), false);
    assert.equal(await leaseB.renew(), true);

    // Graceful release by Instance B lets Instance A acquire again.
    assert.equal(await leaseB.release(), true);
    assert.equal(await leaseA.tryAcquire(), true);
    await leaseA.release();
  });

  it("stops generating deliveries when leadership is lost and lets standby take over", async () => {
    const broker = new FakeRedisBroker();
    const generatedBy: string[] = [];

    const makeSim = (id: string, lease: RedisDistributedLease) =>
      new BallSimulator({
        matchId: "demo",
        intervalMs: 40,
        standbyRetryMs: 30,
        lease,
        tickFn: async () => {
          generatedBy.push(id);
          return {
            ballEvent: makeBall("demo", generatedBy.length),
            matchCompleted: false,
          };
        },
      });

    const leaseA = new RedisDistributedLease({
      client: broker.createLeaseClient(),
      matchId: "demo",
      instanceId: "leader-a",
      ttlMs: 600,
    });
    const leaseB = new RedisDistributedLease({
      client: broker.createLeaseClient(),
      matchId: "demo",
      instanceId: "standby-b",
      ttlMs: 600,
    });

    const simA = makeSim("A", leaseA);
    const simB = makeSim("B", leaseB);

    simA.start();
    await new Promise((resolve) => setTimeout(resolve, 110));
    simB.start();
    await new Promise((resolve) => setTimeout(resolve, 110));

    // Only leader A should have generated balls so far.
    assert.ok(generatedBy.length >= 2);
    assert.equal(generatedBy.every((id) => id === "A"), true);

    // Graceful shutdown of leader A releases lease; standby B takes over.
    await simA.stop();
    await new Promise((resolve) => setTimeout(resolve, 160));
    assert.equal(generatedBy.includes("B"), true);

    await simB.stop();
  });
});
