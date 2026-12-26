import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DeliveryType, InningsStatus } from "../src/generated/prisma/enums";
import {
  loadInningsDetailCards,
  MAX_INNINGS_DETAIL_DELIVERIES,
  type FullInningsAggregates,
} from "../src/repositories/match.repository";
import {
  BALLS_PER_OVER,
  deriveInningsCards,
  type ScoringDeliveryRecord,
} from "../src/services/cricket-scoring.service";

function buildFullAggregatesFromDeliveries(
  deliveries: ScoringDeliveryRecord[]
): FullInningsAggregates {
  const battingMap = new Map<
    string,
    {
      name: string;
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
      isOut: boolean;
      dismissalText: string | null;
    }
  >();
  const bowlingMap = new Map<
    string,
    {
      name: string;
      legalBalls: number;
      runs: number;
      wickets: number;
      maidens: number;
    }
  >();
  const overMap = new Map<
    number,
    {
      overNumber: number;
      runs: number;
      wickets: number;
      legalBalls: number;
      byBowler: Map<string, { legalBalls: number; runs: number }>;
    }
  >();

  const ensureBatter = (name: string) => {
    let row = battingMap.get(name);
    if (!row) {
      row = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        isOut: false,
        dismissalText: null,
      };
      battingMap.set(name, row);
    }
    return row;
  };
  const ensureBowler = (name: string) => {
    let row = bowlingMap.get(name);
    if (!row) {
      row = { name, legalBalls: 0, runs: 0, wickets: 0, maidens: 0 };
      bowlingMap.set(name, row);
    }
    return row;
  };

  for (const d of deliveries) {
    const bat = ensureBatter(d.batter);
    if (d.nonStriker) ensureBatter(d.nonStriker);
    const bowl = ensureBowler(d.bowler);

    if (d.deliveryType !== DeliveryType.WIDE) bat.balls += 1;
    if (
      d.deliveryType === DeliveryType.NORMAL ||
      d.deliveryType === DeliveryType.NO_BALL
    ) {
      bat.runs += d.runs;
      if (d.runs === 4) bat.fours += 1;
      if (d.runs === 6) bat.sixes += 1;
    }

    const bowlerRuns =
      d.deliveryType === DeliveryType.BYE ||
      d.deliveryType === DeliveryType.LEG_BYE ||
      d.deliveryType === DeliveryType.PENALTY
        ? 0
        : d.runs + d.extraRuns;
    bowl.runs += bowlerRuns;
    if (d.isLegal) bowl.legalBalls += 1;

    if (d.wickets > 0) {
      const dismissed = ensureBatter(d.wicketPlayer ?? d.batter);
      dismissed.isOut = true;
      dismissed.dismissalText = d.dismissalType ?? "out";
      if (!(d.dismissalType ?? "").toLowerCase().includes("run out")) {
        bowl.wickets += d.wickets;
      }
    }

    let ov = overMap.get(d.overNumber);
    if (!ov) {
      ov = {
        overNumber: d.overNumber,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        byBowler: new Map(),
      };
      overMap.set(d.overNumber, ov);
    }
    ov.runs += d.runs + d.extraRuns;
    ov.wickets += d.wickets;
    if (d.isLegal) ov.legalBalls += 1;

    const br = ov.byBowler.get(d.bowler) ?? { legalBalls: 0, runs: 0 };
    if (d.isLegal) br.legalBalls += 1;
    br.runs += bowlerRuns;
    ov.byBowler.set(d.bowler, br);
  }

  for (const ov of overMap.values()) {
    for (const [name, br] of ov.byBowler) {
      if (br.legalBalls === BALLS_PER_OVER && br.runs === 0) {
        const bowl = bowlingMap.get(name);
        if (bowl) bowl.maidens += 1;
      }
    }
  }

  // Return BIGINT counts to verify JS Number normalization matches Prisma $queryRaw output.
  return {
    batting: [...battingMap.values()].map((b) => ({
      name: b.name,
      runs: BigInt(b.runs),
      balls: BigInt(b.balls),
      fours: BigInt(b.fours),
      sixes: BigInt(b.sixes),
      isOut: b.isOut,
      dismissalText: b.dismissalText,
    })),
    bowling: [...bowlingMap.values()].map((bw) => ({
      name: bw.name,
      legalBalls: BigInt(bw.legalBalls),
      runs: BigInt(bw.runs),
      wickets: BigInt(bw.wickets),
      maidens: BigInt(bw.maidens),
    })),
    overs: [...overMap.values()].map((ov) => ({
      overNumber: ov.overNumber,
      runs: BigInt(ov.runs),
      wickets: BigInt(ov.wickets),
      legalBalls: BigInt(ov.legalBalls),
    })),
  };
}

function makeLargeInningsDeliveries(totalCount: number): ScoringDeliveryRecord[] {
  const deliveries: ScoringDeliveryRecord[] = [];
  let legalCount = 0;

  for (let seq = 1; seq <= totalCount; seq += 1) {
    // Include extras (wide on seq 20, no-ball on seq 1550, bye on seq 1560) and a maiden over (over 1).
    const isWide = seq === 20;
    const isNoBall = seq === 1_550;
    const isBye = seq === 1_560;
    const isLegal = !isWide && !isNoBall;

    const overNumber = Math.floor(legalCount / BALLS_PER_OVER) + 1;
    const ballNumber = (legalCount % BALLS_PER_OVER) + 1;

    // Early batter & early bowler only appear in first 12 balls (outside latest 1,500 window).
    const batter =
      seq <= 6
        ? "Early Opener"
        : seq === totalCount
          ? "S. Yadav"
          : seq % 2 === 0
            ? "R. Sharma"
            : "T. Varma";
    const nonStriker =
      seq <= 6
        ? "Early Partner"
        : seq === totalCount
          ? "H. Pandya"
          : seq % 2 === 0
            ? "T. Varma"
            : "R. Sharma";
    const bowler =
      seq <= 6
        ? "Early Maiden Bowler"
        : seq >= totalCount - 2
          ? "J. Hazlewood"
          : "B. Kumar";

    const isEarlyWicket = seq === 6;
    const isRunOut = seq === 50;
    const runs =
      seq <= 6
        ? 0
        : isWide || isBye
          ? 0
          : seq === totalCount
            ? 4
            : seq % 7 === 0
              ? 6
              : seq % 3 === 0
                ? 1
                : 0;
    const extraRuns = isWide || isNoBall || isBye ? 1 : 0;
    const deliveryType = isWide
      ? DeliveryType.WIDE
      : isNoBall
        ? DeliveryType.NO_BALL
        : isBye
          ? DeliveryType.BYE
          : DeliveryType.NORMAL;

    deliveries.push({
      seq,
      overNumber,
      ballNumber,
      batter,
      nonStriker,
      bowler,
      runs,
      extraRuns,
      wickets: isEarlyWicket || isRunOut ? 1 : 0,
      wicketPlayer: isEarlyWicket ? "Early Opener" : isRunOut ? "R. Sharma" : null,
      dismissalType: isEarlyWicket ? "bowled" : isRunOut ? "run out" : null,
      deliveryType,
      isLegal,
      createdAt: new Date("2026-12-26T00:00:00.000Z"),
    });

    if (isLegal) legalCount += 1;
  }

  return deliveries;
}

describe("Phase 5.8 — getMatchDetail large innings (> 1,500 deliveries)", () => {
  it("uses a single DESC query without calling aggregates when deliveries <= 1,500", async () => {
    const deliveries = makeLargeInningsDeliveries(12);
    const legalBalls = deliveries.filter((d) => d.isLegal).length;
    const totalRuns = deliveries.reduce((acc, d) => acc + d.runs + d.extraRuns, 0);
    let capturedTake = 0;
    let aggregateCalls = 0;

    const cards = await loadInningsDetailCards(
      {
        fetchLatestDeliveriesDesc: async (_inningsId, take) => {
          capturedTake = take;
          return [...deliveries].sort((a, b) => b.seq - a.seq).slice(0, take);
        },
        fetchFullInningsAggregates: async () => {
          aggregateCalls += 1;
          return { batting: [], bowling: [], overs: [] };
        },
      },
      {
        id: "inn-small",
        inningsNumber: 1,
        battingTeam: "Mumbai Mavericks",
        bowlingTeam: "Bengaluru Blazers",
        totalRuns,
        wickets: 1,
        legalBalls,
        extras: 0,
        target: null,
        status: InningsStatus.IN_PROGRESS,
      },
      20
    );

    assert.equal(capturedTake, MAX_INNINGS_DETAIL_DELIVERIES + 1);
    assert.equal(aggregateCalls, 0);
    assert.equal(cards.oversTimeline.length, 2);
    assert.equal(cards.bowling.find((bw) => bw.name === "Early Maiden Bowler")?.maidens, 1);
    assert.equal(cards.currentOverBalls.length, 6);
  });

  it("keeps the latest 1,500 deliveries in seq ASC order and preserves exact full-innings stats above 1,500", async () => {
    const totalDeliveries = MAX_INNINGS_DETAIL_DELIVERIES + 150; // 1,650 deliveries
    const allDeliveries = makeLargeInningsDeliveries(totalDeliveries);
    const legalBalls = allDeliveries.filter((d) => d.isLegal).length;
    const totalRuns = allDeliveries.reduce((acc, d) => acc + d.runs + d.extraRuns, 0);
    const extras = allDeliveries.reduce((acc, d) => acc + d.extraRuns, 0);
    const wickets = allDeliveries.reduce((acc, d) => acc + d.wickets, 0);

    const expectedFull = deriveInningsCards(allDeliveries);

    let capturedTake = 0;
    let aggregateCalls = 0;

    const actual = await loadInningsDetailCards(
      {
        fetchLatestDeliveriesDesc: async (_inningsId, take) => {
          capturedTake = take;
          return [...allDeliveries].sort((a, b) => b.seq - a.seq).slice(0, take);
        },
        fetchFullInningsAggregates: async () => {
          aggregateCalls += 1;
          return buildFullAggregatesFromDeliveries(allDeliveries);
        },
      },
      {
        id: "inn-large",
        inningsNumber: 1,
        battingTeam: "Mumbai Mavericks",
        bowlingTeam: "Bengaluru Blazers",
        totalRuns,
        wickets,
        legalBalls,
        extras,
        target: null,
        status: InningsStatus.IN_PROGRESS,
      },
      300
    );

    assert.equal(capturedTake, MAX_INNINGS_DETAIL_DELIVERIES + 1);
    assert.equal(aggregateCalls, 1);

    // Exact match against full un-truncated derivation across batting, bowling, maidens,
    // overs timeline, current over balls, and post-delivery striker/bowler flags.
    assert.deepEqual(actual.batting, expectedFull.batting);
    assert.deepEqual(actual.bowling, expectedFull.bowling);
    assert.deepEqual(actual.oversTimeline, expectedFull.oversTimeline);
    assert.deepEqual(actual.currentOverBalls, expectedFull.currentOverBalls);

    // Confirm early-only players outside the latest 1,500 window are retained with exact figures.
    const earlyOpener = actual.batting.find((b) => b.name === "Early Opener");
    assert.ok(earlyOpener);
    assert.equal(earlyOpener.isOut, true);
    assert.equal(earlyOpener.dismissalText, "bowled");
    const earlyBowler = actual.bowling.find((bw) => bw.name === "Early Maiden Bowler");
    assert.ok(earlyBowler);
    assert.equal(earlyBowler.maidens, 1);
    assert.equal(earlyBowler.wickets, 1);

    // Confirm latest-delivery players are active (not stale ball #1,500 players).
    assert.equal(actual.batting.find((b) => b.name === "S. Yadav")?.isOnStrike, true);
    assert.equal(actual.bowling.find((bw) => bw.name === "J. Hazlewood")?.isCurrent, true);
    assert.equal(actual.currentOverBalls.at(-1), "4");
  });
});
