import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DeliveryType } from "../src/generated/prisma/enums";
import {
  applyDeliveryToInnings,
  calculateRequiredRunRate,
  calculateRunRate,
  deriveInningsCards,
  formatCurrentOverChip,
  getOversFromLegalBalls,
  isLegalDeliveryType,
  type InningsProgressionState,
  type ScoringDeliveryRecord,
} from "../src/services/cricket-scoring.service";

function createInitialState(
  overrides: Partial<InningsProgressionState> = {}
): InningsProgressionState {
  return {
    inningsNumber: 1,
    totalRuns: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    target: null,
    oversPerInnings: 20,
    striker: "A. One",
    nonStriker: "B. Two",
    currentBowler: "Bowl 1",
    batterOrder: ["A. One", "B. Two", "C. Three", "D. Four"],
    bowlerOrder: ["Bowl 1", "Bowl 2"],
    nextBatterIndex: 2,
    bowlerIndex: 0,
    ...overrides,
  };
}

describe("Cricket scoring engine", () => {
  it("classifies legal vs illegal deliveries correctly", () => {
    assert.equal(isLegalDeliveryType(DeliveryType.NORMAL), true);
    assert.equal(isLegalDeliveryType(DeliveryType.BYE), true);
    assert.equal(isLegalDeliveryType(DeliveryType.LEG_BYE), true);
    assert.equal(isLegalDeliveryType(DeliveryType.WIDE), false);
    assert.equal(isLegalDeliveryType(DeliveryType.NO_BALL), false);
    assert.equal(isLegalDeliveryType(DeliveryType.PENALTY), false);
  });

  it("calculates integer overs and run rate without floating-point overs math", () => {
    assert.deepEqual(getOversFromLegalBalls(0), { overs: 0, balls: 0, display: "0.0" });
    assert.deepEqual(getOversFromLegalBalls(5), { overs: 0, balls: 5, display: "0.5" });
    assert.deepEqual(getOversFromLegalBalls(6), { overs: 1, balls: 0, display: "1.0" });
    assert.deepEqual(getOversFromLegalBalls(119), { overs: 19, balls: 5, display: "19.5" });
    assert.deepEqual(getOversFromLegalBalls(120), { overs: 20, balls: 0, display: "20.0" });

    assert.equal(calculateRunRate(0, 0), 0);
    assert.equal(calculateRunRate(12, 6), 12);
    assert.equal(calculateRunRate(10, 3), 20);
    assert.equal(calculateRunRate(50, 36), 8.33);

    assert.equal(calculateRequiredRunRate(null, 10, 6, 20), null);
    assert.equal(calculateRequiredRunRate(101, 101, 60, 20), 0);
    assert.equal(calculateRequiredRunRate(121, 61, 60, 20), 6);
  });

  it("scores normal runs, fours, sixes, and rotates strike on odd runs", () => {
    const start = createInitialState();

    const one = applyDeliveryToInnings(start, {
      runs: 1,
      extraRuns: 0,
      wickets: 0,
      deliveryType: DeliveryType.NORMAL,
      batter: start.striker,
      nonStriker: start.nonStriker,
      bowler: start.currentBowler,
    });
    assert.equal(one.nextTotalRuns, 1);
    assert.equal(one.nextLegalBalls, 1);
    assert.equal(one.overNumber, 1);
    assert.equal(one.ballNumber, 1);
    assert.equal(one.nextState.striker, "B. Two");
    assert.equal(one.nextState.nonStriker, "A. One");

    const four = applyDeliveryToInnings(one.nextState, {
      runs: 4,
      extraRuns: 0,
      wickets: 0,
      deliveryType: DeliveryType.NORMAL,
      batter: one.nextState.striker,
      nonStriker: one.nextState.nonStriker,
      bowler: one.nextState.currentBowler,
    });
    assert.equal(four.nextTotalRuns, 5);
    assert.equal(four.nextLegalBalls, 2);
    assert.equal(four.nextState.striker, "B. Two");

    const six = applyDeliveryToInnings(four.nextState, {
      runs: 6,
      extraRuns: 0,
      wickets: 0,
      deliveryType: DeliveryType.NORMAL,
      batter: four.nextState.striker,
      nonStriker: four.nextState.nonStriker,
      bowler: four.nextState.currentBowler,
    });
    assert.equal(six.nextTotalRuns, 11);
    assert.equal(six.nextLegalBalls, 3);
    assert.equal(six.overs.display, "0.3");
  });

  it("handles wides and no-balls without incrementing legalBalls", () => {
    const start = createInitialState();

    const wide = applyDeliveryToInnings(start, {
      runs: 0,
      extraRuns: 1,
      wickets: 0,
      deliveryType: DeliveryType.WIDE,
      batter: start.striker,
      nonStriker: start.nonStriker,
      bowler: start.currentBowler,
    });
    assert.equal(wide.isLegal, false);
    assert.equal(wide.nextLegalBalls, 0);
    assert.equal(wide.nextTotalRuns, 1);
    assert.equal(wide.nextExtras, 1);
    assert.equal(wide.overNumber, 1);
    assert.equal(wide.ballNumber, 1);
    assert.equal(wide.nextState.striker, "A. One");

    const noballFour = applyDeliveryToInnings(wide.nextState, {
      runs: 4,
      extraRuns: 1,
      wickets: 0,
      deliveryType: DeliveryType.NO_BALL,
      batter: wide.nextState.striker,
      nonStriker: wide.nextState.nonStriker,
      bowler: wide.nextState.currentBowler,
    });
    assert.equal(noballFour.isLegal, false);
    assert.equal(noballFour.nextLegalBalls, 0);
    assert.equal(noballFour.nextTotalRuns, 6);
    assert.equal(noballFour.nextExtras, 2);
    assert.equal(noballFour.runRate, 0);
  });

  it("treats byes and leg-byes as legal deliveries and swaps strike on odd runs", () => {
    const start = createInitialState();

    const bye = applyDeliveryToInnings(start, {
      runs: 0,
      extraRuns: 1,
      wickets: 0,
      deliveryType: DeliveryType.BYE,
      batter: start.striker,
      nonStriker: start.nonStriker,
      bowler: start.currentBowler,
    });
    assert.equal(bye.isLegal, true);
    assert.equal(bye.nextLegalBalls, 1);
    assert.equal(bye.nextExtras, 1);
    assert.equal(bye.nextState.striker, "B. Two");

    const legBye = applyDeliveryToInnings(bye.nextState, {
      runs: 0,
      extraRuns: 2,
      wickets: 0,
      deliveryType: DeliveryType.LEG_BYE,
      batter: bye.nextState.striker,
      nonStriker: bye.nextState.nonStriker,
      bowler: bye.nextState.currentBowler,
    });
    assert.equal(legBye.isLegal, true);
    assert.equal(legBye.nextLegalBalls, 2);
    assert.equal(legBye.nextTotalRuns, 3);
    assert.equal(legBye.nextExtras, 3);
    assert.equal(legBye.nextState.striker, "B. Two");
  });

  it("handles wickets, brings in next batter, and completes over with strike swap and bowler rotation", () => {
    const fiveBallsIn = createInitialState({ legalBalls: 5, totalRuns: 10 });

    const wicketBall = applyDeliveryToInnings(fiveBallsIn, {
      runs: 0,
      extraRuns: 0,
      wickets: 1,
      deliveryType: DeliveryType.NORMAL,
      batter: fiveBallsIn.striker,
      nonStriker: fiveBallsIn.nonStriker,
      bowler: fiveBallsIn.currentBowler,
      wicketPlayer: "A. One",
      dismissalType: "bowled",
    });

    assert.equal(wicketBall.nextWickets, 1);
    assert.equal(wicketBall.nextLegalBalls, 6);
    assert.equal(wicketBall.overCompleted, true);
    assert.equal(wicketBall.overs.display, "1.0");
    // C. Three replaced A. One, then over-end swap puts B. Two on strike for over 2.
    assert.equal(wicketBall.nextState.striker, "B. Two");
    assert.equal(wicketBall.nextState.nonStriker, "C. Three");
    assert.equal(wicketBall.nextState.currentBowler, "Bowl 2");
  });

  it("detects innings completion on 10th wicket, overs exhausted, or chased target", () => {
    const nineDown = createInitialState({ wickets: 9, legalBalls: 10 });
    const allOut = applyDeliveryToInnings(nineDown, {
      runs: 0,
      extraRuns: 0,
      wickets: 1,
      deliveryType: DeliveryType.NORMAL,
      batter: nineDown.striker,
      nonStriker: nineDown.nonStriker,
      bowler: nineDown.currentBowler,
    });
    assert.equal(allOut.nextWickets, 10);
    assert.equal(allOut.inningsCompleted, true);

    const chase = createInitialState({ target: 50, totalRuns: 46, legalBalls: 10 });
    const win = applyDeliveryToInnings(chase, {
      runs: 4,
      extraRuns: 0,
      wickets: 0,
      deliveryType: DeliveryType.NORMAL,
      batter: chase.striker,
      nonStriker: chase.nonStriker,
      bowler: chase.currentBowler,
    });
    assert.equal(win.inningsCompleted, true);
    assert.equal(win.matchCompleted, true);
  });

  it("derives batting card, bowler runs/maidens/wickets, and over chips accurately", () => {
    const now = new Date("2026-12-25T00:00:00.000Z");
    const deliveries: ScoringDeliveryRecord[] = [
      {
        seq: 1,
        overNumber: 1,
        ballNumber: 1,
        batter: "R. Sharma",
        nonStriker: "I. Kishan",
        bowler: "J. Hazlewood",
        runs: 0,
        extraRuns: 1,
        wickets: 0,
        deliveryType: DeliveryType.WIDE,
        isLegal: false,
        createdAt: now,
      },
      {
        seq: 2,
        overNumber: 1,
        ballNumber: 1,
        batter: "R. Sharma",
        nonStriker: "I. Kishan",
        bowler: "J. Hazlewood",
        runs: 4,
        extraRuns: 0,
        wickets: 0,
        deliveryType: DeliveryType.NORMAL,
        isLegal: true,
        createdAt: now,
      },
      {
        seq: 3,
        overNumber: 1,
        ballNumber: 2,
        batter: "R. Sharma",
        nonStriker: "I. Kishan",
        bowler: "J. Hazlewood",
        runs: 0,
        extraRuns: 2,
        wickets: 0,
        deliveryType: DeliveryType.BYE,
        isLegal: true,
        createdAt: now,
      },
      {
        seq: 4,
        overNumber: 1,
        ballNumber: 3,
        batter: "R. Sharma",
        nonStriker: "I. Kishan",
        bowler: "J. Hazlewood",
        runs: 0,
        extraRuns: 0,
        wickets: 1,
        wicketPlayer: "I. Kishan",
        dismissalType: "run out",
        deliveryType: DeliveryType.NORMAL,
        isLegal: true,
        createdAt: now,
      },
    ];

    const cards = deriveInningsCards(deliveries);
    const sharma = cards.batting.find((b) => b.name === "R. Sharma");
    const kishan = cards.batting.find((b) => b.name === "I. Kishan");
    const hazlewood = cards.bowling.find((b) => b.name === "J. Hazlewood");

    assert.ok(sharma && kishan && hazlewood);
    // Wide excluded from batter balls faced; bye counts as ball faced (4 + bye + run-out = 3).
    assert.equal(sharma.runs, 4);
    assert.equal(sharma.balls, 3);
    assert.equal(sharma.fours, 1);
    assert.equal(kishan.isOut, true);
    // Bowler charged wide (1) + four (4) = 5; bye (2) excluded; run-out not credited.
    assert.equal(hazlewood.runs, 5);
    assert.equal(hazlewood.overs, "0.3");
    assert.equal(hazlewood.wickets, 0);
    assert.deepEqual(cards.currentOverBalls, ["Wd", "4", "2B", "W"]);
    assert.equal(formatCurrentOverChip(deliveries[0]), "Wd");
    assert.equal(formatCurrentOverChip(deliveries[1]), "4");
    assert.equal(cards.oversTimeline[0]?.runs, 7);
  });
});
