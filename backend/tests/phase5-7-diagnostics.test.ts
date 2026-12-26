import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DeliveryType } from "../src/generated/prisma/enums";
import {
  BallSimulator,
  createSimulatorMetricsLogger,
  SimulatorManager,
  type SimulatorTickMetrics,
} from "../src/simulator/ball.simulator";
import { createBallEvent } from "../src/websocket/protocol";

    describe("Phase 5.7/5.8 — Simulator structured timing diagnostics", () => {
      it("reports tick_ok and tick_error timing metrics with dbCommitMs, intervalMs, errorCode and without leaking secrets", async () => {
        const recorded: SimulatorTickMetrics[] = [];
        let attempt = 0;

        const sim = new BallSimulator({
          matchId: "demo",
          intervalMs: 25,
          maxBackoffMs: 100,
          onTickMetrics: (m) => recorded.push(m),
          onError: () => {
            // Suppress console noise in unit test.
          },
          tickFn: async () => {
            attempt += 1;
            if (attempt === 1) {
              throw Object.assign(
                new Error("Transaction failed postgresql://user:supersecret@host/db"),
                { name: "PrismaClientKnownRequestError", code: "P2028" }
              );
            }
            return {
              matchCompleted: true,
              dbMetrics: {
                txMs: 142,
                lockMs: 18,
                cacheHit: true,
              },
              ballEvent: createBallEvent({
                seq: 1,
                matchId: "demo",
                inningsNumber: 1,
                overNumber: 1,
                ballNumber: 1,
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
                timestamp: "2026-12-26T00:00:00.000Z",
              }),
            };
          },
        });

        sim.start();
        await new Promise((resolve) => setTimeout(resolve, 180));
        await sim.stop();

        assert.equal(recorded.length >= 2, true);
        assert.equal(recorded[0].event, "tick_error");
        assert.equal(recorded[0].intervalMs, 25);
        assert.equal(recorded[0].errorCode, "P2028");
        assert.equal(recorded[0].consecutiveFailures, 1);
        assert.equal(recorded[0].nextDelayMs, 50);
        assert.equal(JSON.stringify(recorded).includes("supersecret"), false);

        assert.equal(recorded[1].event, "tick_ok");
        assert.equal(recorded[1].seq, 1);
        assert.equal(recorded[1].intervalMs, 25);
        assert.equal(recorded[1].dbCommitMs, 142);
        assert.equal(recorded[1].dbLockMs, 18);
        assert.equal(recorded[1].dbCacheHit, true);
        assert.equal(recorded[1].consecutiveFailures, 0);
      });

      it("wires onTickMetrics through SimulatorManager and logs only normal ticks via createSimulatorMetricsLogger", async () => {
        const received: SimulatorTickMetrics[] = [];
        const logged: Array<{ tag: string; payload: string }> = [];
        const logger = createSimulatorMetricsLogger((tag, payload) => {
          logged.push({ tag, payload });
        });

        const manager = new SimulatorManager(async () => ({
          matchCompleted: true,
          dbMetrics: { txMs: 120, lockMs: 15, cacheHit: true },
          ballEvent: createBallEvent({
            seq: 7,
            matchId: "demo",
            inningsNumber: 1,
            overNumber: 2,
            ballNumber: 1,
            batter: "R. Sharma",
            nonStriker: "I. Kishan",
            bowler: "B. Kumar",
            runs: 4,
            extraRuns: 0,
            wickets: 0,
            deliveryType: DeliveryType.NORMAL,
            isLegal: true,
            wicketPlayer: null,
            dismissalType: null,
            timestamp: "2026-12-26T00:00:00.000Z",
          }),
        }));

        manager.setOnTickMetrics((m) => {
          received.push(m);
          logger(m);
        });

        manager.start("demo", 20);
        await new Promise((resolve) => setTimeout(resolve, 90));
        await manager.stopAll();

        assert.equal(received.length, 1);
        assert.equal(received[0].dbCommitMs, 120);
        assert.equal(received[0].intervalMs, 20);
        assert.equal(logged.length, 1);
        assert.equal(logged[0].tag, "[SIM_TIMING]");
        const parsed = JSON.parse(logged[0].payload) as SimulatorTickMetrics;
        assert.equal(parsed.seq, 7);
        assert.equal(parsed.dbCommitMs, 120);

        // Slow ticks and errors are skipped by the normal logger to avoid double-logging console.warn.
        logger({
          matchId: "demo",
          event: "tick_ok",
          seq: 8,
          intervalMs: 2_800,
          tickDurationMs: 1_500,
          interCommitMs: 3_200,
          withinTarget: false,
          nextDelayMs: 1_300,
          consecutiveFailures: 0,
        });
        logger({
          matchId: "demo",
          event: "tick_error",
          intervalMs: 2_800,
          tickDurationMs: 400,
          interCommitMs: 2_900,
          nextDelayMs: 5_600,
          consecutiveFailures: 1,
          errorName: "Error",
          errorCode: "ECONNRESET",
        });
        assert.equal(logged.length, 1);
      });
    });
