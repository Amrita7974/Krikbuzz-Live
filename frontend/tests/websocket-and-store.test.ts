import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BallSequenceTracker,
  buildWebSocketUrl,
  computeReconnectDelay,
  parseWsMessage,
} from "@/lib/socket";
import { useMatchStore } from "@/store";
import { ballToCommentaryEntry } from "@/utils";
import type { BallRecord, WsBallEvent } from "@/types";

function makeBallRecord(matchId: string, seq: number): BallRecord {
  return {
    seq,
    matchId,
    inningsNumber: 1,
    overNumber: Math.floor((seq - 1) / 6) + 1,
    ballNumber: ((seq - 1) % 6) + 1,
    batter: "R. Sharma",
    nonStriker: "I. Kishan",
    bowler: "J. Hazlewood",
    runs: 4,
    extraRuns: 0,
    wickets: 0,
    wicketPlayer: null,
    dismissalType: null,
    deliveryType: "NORMAL",
    isLegal: true,
    timestamp: "2026-12-25T00:00:00.000Z",
  };
}

describe("Frontend native WebSocket helpers", () => {
  it("builds match WebSocket URL with matchId and non-negative since", () => {
    assert.equal(
      buildWebSocketUrl("ws://localhost:5000/ws", "demo", 7),
      "ws://localhost:5000/ws?matchId=demo&since=7"
    );
    assert.equal(
      buildWebSocketUrl("ws://localhost:5000/ws", "demo", -3),
      "ws://localhost:5000/ws?matchId=demo&since=0"
    );
  });

  it("computes bounded exponential reconnect backoff", () => {
    assert.equal(computeReconnectDelay(0), 1000);
    assert.equal(computeReconnectDelay(1), 2000);
    assert.equal(computeReconnectDelay(2), 4000);
    assert.equal(computeReconnectDelay(10), 16000);
  });

  it("validates incoming WebSocket JSON envelopes strictly", () => {
    const ack = parseWsMessage(
      JSON.stringify({
        type: "connection:ack",
        matchId: "demo",
        since: 0,
        connectedAt: "2026-12-25T00:00:00.000Z",
      })
    );
    assert.equal(ack?.type, "connection:ack");

    const ballEvent: WsBallEvent = {
      type: "ball",
      ...makeBallRecord("demo", 5),
    };
    const parsedBall = parseWsMessage(JSON.stringify(ballEvent));
    assert.equal(parsedBall?.type, "ball");

    assert.equal(parseWsMessage("not-json"), null);
    assert.equal(
      parseWsMessage(JSON.stringify({ type: "ball", seq: -1, matchId: "demo" })),
      null
    );
    assert.equal(
      parseWsMessage(JSON.stringify({ type: "unknown", matchId: "demo" })),
      null
    );
  });

  it("tracks sequence numbers and rejects duplicate or older balls", () => {
    const tracker = new BallSequenceTracker(2);
    assert.equal(tracker.getLastSeq(), 2);
    assert.equal(tracker.accept(1), false);
    assert.equal(tracker.accept(2), false);
    assert.equal(tracker.accept(3), true);
    assert.equal(tracker.accept(3), false);
    assert.equal(tracker.accept(4), true);
    assert.equal(tracker.getLastSeq(), 4);
  });
});

describe("Frontend ball formatting and store merge safety", () => {
  it("converts delivery records deterministically for deduplication", () => {
    const entry = ballToCommentaryEntry(makeBallRecord("demo", 1));
    assert.equal(entry.id, "ball-demo-1");
    assert.equal(entry.ballLabel, "0.1");
    assert.equal(entry.outcome, "four");
    assert.equal(entry.runsScored, 4);

    const wide = ballToCommentaryEntry({
      ...makeBallRecord("demo", 2),
      runs: 0,
      extraRuns: 1,
      deliveryType: "WIDE",
      isLegal: false,
    });
    assert.equal(wide.outcome, "wide");
    assert.equal(wide.runsScored, 1);

    const wicket = ballToCommentaryEntry({
      ...makeBallRecord("demo", 3),
      runs: 0,
      wickets: 1,
      wicketPlayer: "R. Sharma",
      dismissalType: "bowled",
    });
    assert.equal(wicket.outcome, "wicket");
    assert.equal(wicket.isWicket, true);
  });

  it("merges REST catch-up and live WS balls without duplicates or overwriting newer seqs", () => {
    const store = useMatchStore.getState();
    store.resetActiveMatch();

    // Live WS ball 3 arrives before stale REST response [1, 2].
    store.prependCommentary(ballToCommentaryEntry(makeBallRecord("demo", 3)));
    store.mergeCommentary([
      ballToCommentaryEntry(makeBallRecord("demo", 1)),
      ballToCommentaryEntry(makeBallRecord("demo", 2)),
      ballToCommentaryEntry(makeBallRecord("demo", 3)),
    ]);

    const commentary = useMatchStore.getState().commentary;
    assert.deepEqual(
      commentary.map((c) => c.id),
      ["ball-demo-3", "ball-demo-2", "ball-demo-1"]
    );

    store.resetActiveMatch();
    assert.equal(useMatchStore.getState().commentary.length, 0);
  });

  it("deduplicates realtime chat messages by id", () => {
    const store = useMatchStore.getState();
    store.resetActiveMatch();

    const msg = {
      id: "chat-1",
      matchId: "demo",
      userId: "u1",
      userName: "Aarav",
      userRole: "fan" as const,
      text: "Great shot!",
      createdAt: "2026-12-25T00:00:00.000Z",
    };

    store.appendChatMessage(msg);
    store.appendChatMessage(msg);
    assert.equal(useMatchStore.getState().chatMessages.length, 1);
  });

  it("parses commentary and summary WS events and merges AI commentary without duplicates", () => {
    const commentaryEvent = parseWsMessage(
      JSON.stringify({
        type: "commentary",
        matchId: "demo",
        commentary: {
          id: "com-1",
          matchId: "demo",
          deliveryId: "del-1",
          seq: 1,
          inningsNumber: 1,
          overNumber: 1,
          ballNumber: 1,
          batter: "R. Sharma",
          bowler: "J. Hazlewood",
          runs: 4,
          extraRuns: 0,
          wickets: 0,
          deliveryType: "NORMAL",
          isLegal: true,
          wicketPlayer: null,
          dismissalType: null,
          text: "Over 0.1: R. Sharma scores 4 runs off J. Hazlewood.",
          timestamp: "2026-12-25T00:00:00.000Z",
          generatedAt: "2026-12-25T00:00:01.000Z",
        },
      })
    );
    assert.equal(commentaryEvent?.type, "commentary");

    const summaryEvent = parseWsMessage(
      JSON.stringify({
        type: "summary",
        matchId: "demo",
        summary: {
          id: "sum-1",
          matchId: "demo",
          inningsId: "inn-1",
          inningsNumber: 1,
          battingTeam: "Mumbai Strikers",
          bowlingTeam: "Chennai Titans",
          overview: "Completed innings.",
          highlights: ["H1", "H2", "H3"],
          keyEvents: [],
          wicketsSummary: [],
          topBatting: null,
          model: "gemini-2.5-flash",
          createdAt: "2026-12-25T00:01:00.000Z",
        },
      })
    );
    assert.equal(summaryEvent?.type, "summary");

    const store = useMatchStore.getState();
    store.resetActiveMatch();

    // Base ball arrives first, then AI commentary enriches the exact same row without duplicating.
    store.prependCommentary(ballToCommentaryEntry(makeBallRecord("demo", 1)));
    assert.equal(commentaryEvent?.type, "commentary");
    if (commentaryEvent?.type === "commentary") {
      store.applyAiCommentary(commentaryEvent.commentary);
      store.applyAiCommentary(commentaryEvent.commentary);
    }
    // Re-merging ball event must preserve persisted AI commentary text.
    store.mergeCommentary([ballToCommentaryEntry(makeBallRecord("demo", 1))]);

    const entries = useMatchStore.getState().commentary;
    assert.equal(entries.length, 1);
    assert.equal(
      entries[0].aiText,
      "Over 0.1: R. Sharma scores 4 runs off J. Hazlewood."
    );
    assert.equal(entries[0].source, "ai");

    if (summaryEvent?.type === "summary") {
      store.upsertInningsSummary(summaryEvent.summary);
      store.upsertInningsSummary({
        ...summaryEvent.summary,
        id: "sum-2",
        inningsId: "inn-2",
        inningsNumber: 2,
      });
      store.upsertInningsSummary(summaryEvent.summary);
    }
    const summaries = useMatchStore.getState().inningsSummaries;
    assert.deepEqual(
      summaries.map((s) => s.inningsNumber),
      [2, 1]
    );
  });
});
