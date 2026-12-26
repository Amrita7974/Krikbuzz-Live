import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { describe, it } from "node:test";
import {
  MAX_COMMENTARY_ENTRIES,
  useMatchStore,
  useUIStore,
} from "@/store";
import { ballToCommentaryEntry } from "@/utils";
import type { BallRecord, MatchDetail } from "@/types";

function makeBallRecord(matchId: string, seq: number, inningsNumber = 1): BallRecord {
  return {
    seq,
    matchId,
    inningsNumber,
    overNumber: Math.floor((seq - 1) / 6) + 1,
    ballNumber: ((seq - 1) % 6) + 1,
    batter: "R. Sharma",
    nonStriker: "I. Kishan",
    bowler: "J. Hazlewood",
    runs: seq % 4 === 0 ? 4 : 1,
    extraRuns: 0,
    wickets: 0,
    wicketPlayer: null,
    dismissalType: null,
    deliveryType: "NORMAL",
    isLegal: true,
    timestamp: "2026-12-26T00:00:00.000Z",
  };
}

function makeMatchDetail(latestSeq: number): MatchDetail {
  return {
    id: "demo",
    title: "Mumbai Mavericks vs Bengaluru Blazers",
    seriesName: "Krikbuzz Premier Showcase",
    format: "T20",
    status: "live",
    venue: "Wankhede Stadium, Mumbai",
    startTime: "2026-12-26T00:00:00.000Z",
    homeTeam: { id: "mum", name: "Mumbai Mavericks", shortName: "MUM" },
    awayTeam: { id: "blr", name: "Bengaluru Blazers", shortName: "BLR" },
    innings: [],
    batting: [],
    bowling: [],
    currentOverBalls: [],
    latestSeq,
    updatedAt: "2026-12-26T00:00:00.000Z",
  };
}

describe("Phase 5.7 — Store batching, bounding, and UI state", () => {
  it("batches 2,000 deliveries quickly, deduplicates, bounds to MAX_COMMENTARY_ENTRIES, and keeps newest seqs", () => {
    const store = useMatchStore.getState();
    store.resetActiveMatch();

    const entries = Array.from({ length: 2_000 }, (_, i) =>
      ballToCommentaryEntry(makeBallRecord("demo", i + 1, i >= 1_000 ? 2 : 1))
    );
    // Include duplicates from overlapping replay/live delivery windows.
    entries.push(
      ballToCommentaryEntry(makeBallRecord("demo", 1_999, 2)),
      ballToCommentaryEntry(makeBallRecord("demo", 2_000, 2))
    );

    const started = performance.now();
    store.applyBallBatch(entries, makeMatchDetail(2_000));
    const elapsedMs = performance.now() - started;

    const state = useMatchStore.getState();
    assert.ok(elapsedMs < 500, `Expected fast batch merge (<500ms), took ${elapsedMs.toFixed(1)}ms`);
    assert.equal(state.commentary.length, MAX_COMMENTARY_ENTRIES);
    assert.equal(state.commentary[0]?.id, "ball-demo-2000");
    assert.equal(
      state.commentary[MAX_COMMENTARY_ENTRIES - 1]?.id,
      `ball-demo-${2_000 - MAX_COMMENTARY_ENTRIES + 1}`
    );
    assert.equal(state.activeMatch?.latestSeq, 2_000);

    // Stale score snapshot must NOT overwrite newer activeMatch.
    store.applyBallBatch(
      [ballToCommentaryEntry(makeBallRecord("demo", 1_995, 2))],
      makeMatchDetail(1_995)
    );
    assert.equal(useMatchStore.getState().activeMatch?.latestSeq, 2_000);

    store.resetActiveMatch();
  });

  it("merges AI commentary batches in one pass and preserves AI text on ball re-merge", () => {
    const store = useMatchStore.getState();
    store.resetActiveMatch();

    store.mergeCommentary([
      ballToCommentaryEntry(makeBallRecord("demo", 1)),
      ballToCommentaryEntry(makeBallRecord("demo", 2)),
    ]);

    store.applyAiCommentaryBatch([
      {
        id: "ai-1",
        matchId: "demo",
        deliveryId: "del-1",
        seq: 1,
        inningsNumber: 1,
        overNumber: 1,
        ballNumber: 1,
        batter: "R. Sharma",
        bowler: "J. Hazlewood",
        runs: 1,
        extraRuns: 0,
        wickets: 0,
        deliveryType: "NORMAL",
        isLegal: true,
        wicketPlayer: null,
        dismissalType: null,
        text: "AI commentary for ball 1",
        timestamp: "2026-12-26T00:00:00.000Z",
        generatedAt: "2026-12-26T00:00:01.000Z",
      },
      {
        id: "ai-2",
        matchId: "demo",
        deliveryId: "del-2",
        seq: 2,
        inningsNumber: 1,
        overNumber: 1,
        ballNumber: 2,
        batter: "R. Sharma",
        bowler: "J. Hazlewood",
        runs: 1,
        extraRuns: 0,
        wickets: 0,
        deliveryType: "NORMAL",
        isLegal: true,
        wicketPlayer: null,
        dismissalType: null,
        text: "AI commentary for ball 2",
        timestamp: "2026-12-26T00:00:03.000Z",
        generatedAt: "2026-12-26T00:00:04.000Z",
      },
    ]);

    // Re-merging raw balls must retain persisted AI commentary text.
    store.mergeCommentary([ballToCommentaryEntry(makeBallRecord("demo", 2))]);

    const items = useMatchStore.getState().commentary;
    assert.equal(items.length, 2);
    assert.equal(items[0]?.aiText, "AI commentary for ball 2");
    assert.equal(items[1]?.aiText, "AI commentary for ball 1");

    store.resetActiveMatch();
  });

  it("toggles and resets mobile navigation state cleanly", () => {
    const ui = useUIStore.getState();
    ui.setMobileNavOpen(false);
    assert.equal(useUIStore.getState().isMobileNavOpen, false);

    ui.toggleMobileNav();
    assert.equal(useUIStore.getState().isMobileNavOpen, true);

    ui.toggleMobileNav();
    assert.equal(useUIStore.getState().isMobileNavOpen, false);

    ui.toggleMobileNav();
    ui.setMobileNavOpen(false);
    assert.equal(useUIStore.getState().isMobileNavOpen, false);
  });
});
