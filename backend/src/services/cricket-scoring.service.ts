import { DeliveryType } from "../generated/prisma/enums";
import type {
  BatterStatsDto,
  BowlerStatsDto,
  OverRunPointDto,
} from "../types/match";

export const BALLS_PER_OVER = 6;
export const MAX_WICKETS_PER_INNINGS = 10;

export interface DeliveryOutcomeInput {
  runs: number;
  extraRuns: number;
  wickets: number;
  deliveryType: DeliveryType;
  batter: string;
  nonStriker: string | null;
  bowler: string;
  wicketPlayer?: string | null;
  dismissalType?: string | null;
}

export interface ScoringDeliveryRecord extends DeliveryOutcomeInput {
  seq: number;
  overNumber: number;
  ballNumber: number;
  isLegal: boolean;
  createdAt: Date;
}

export interface InningsProgressionState {
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  target: number | null;
  oversPerInnings: number;
  striker: string;
  nonStriker: string;
  currentBowler: string;
  batterOrder: string[];
  bowlerOrder: string[];
  nextBatterIndex: number;
  bowlerIndex: number;
}

export interface AppliedDeliveryResult {
  isLegal: boolean;
  overNumber: number;
  ballNumber: number;
  totalRunsDelta: number;
  extrasDelta: number;
  nextTotalRuns: number;
  nextWickets: number;
  nextLegalBalls: number;
  nextExtras: number;
  overCompleted: boolean;
  inningsCompleted: boolean;
  matchCompleted: boolean;
  runRate: number;
  requiredRunRate: number | null;
  overs: { overs: number; balls: number; display: string };
  nextState: InningsProgressionState;
}

export function isLegalDeliveryType(type: DeliveryType): boolean {
  return (
    type === DeliveryType.NORMAL ||
    type === DeliveryType.BYE ||
    type === DeliveryType.LEG_BYE
  );
}

export function getOversFromLegalBalls(legalBalls: number): {
  overs: number;
  balls: number;
  display: string;
} {
  const safeBalls = Math.max(0, Math.trunc(legalBalls));
  const overs = Math.floor(safeBalls / BALLS_PER_OVER);
  const balls = safeBalls % BALLS_PER_OVER;
  return { overs, balls, display: `${overs}.${balls}` };
}

export function calculateRunRate(totalRuns: number, legalBalls: number): number {
  if (legalBalls <= 0 || totalRuns < 0) return 0;
  return Math.round(((totalRuns * BALLS_PER_OVER) / legalBalls) * 100) / 100;
}

export function calculateRequiredRunRate(
  target: number | null,
  totalRuns: number,
  legalBalls: number,
  oversPerInnings: number
): number | null {
  if (target === null) return null;
  const runsNeeded = Math.max(0, target - totalRuns);
  if (runsNeeded === 0) return 0;
  const ballsRemaining = oversPerInnings * BALLS_PER_OVER - legalBalls;
  if (ballsRemaining <= 0) return null;
  return Math.round(((runsNeeded * BALLS_PER_OVER) / ballsRemaining) * 100) / 100;
}

export function formatCurrentOverChip(delivery: {
  runs: number;
  extraRuns: number;
  wickets: number;
  deliveryType: DeliveryType;
}): string {
  if (delivery.wickets > 0) return "W";
  switch (delivery.deliveryType) {
    case DeliveryType.WIDE:
      return delivery.extraRuns > 1 ? `${delivery.extraRuns}Wd` : "Wd";
    case DeliveryType.NO_BALL:
      return delivery.runs > 0 ? `${delivery.runs}Nb` : "Nb";
    case DeliveryType.BYE:
      return `${delivery.extraRuns}B`;
    case DeliveryType.LEG_BYE:
      return `${delivery.extraRuns}Lb`;
    case DeliveryType.PENALTY:
      return `${delivery.extraRuns}P`;
    default:
      return String(delivery.runs);
  }
}

export function applyDeliveryToInnings(
  state: InningsProgressionState,
  delivery: DeliveryOutcomeInput
): AppliedDeliveryResult {
  if (delivery.runs < 0 || delivery.extraRuns < 0 || delivery.wickets < 0) {
    throw new Error("Delivery runs, extraRuns, and wickets must be non-negative");
  }

  const isLegal = isLegalDeliveryType(delivery.deliveryType);
  const overNumber = Math.floor(state.legalBalls / BALLS_PER_OVER) + 1;
  const ballNumber = (state.legalBalls % BALLS_PER_OVER) + 1;

  const totalRunsDelta = delivery.runs + delivery.extraRuns;
  const extrasDelta = delivery.extraRuns;
  const nextTotalRuns = state.totalRuns + totalRunsDelta;
  const nextExtras = state.extras + extrasDelta;
  const nextWickets = Math.min(
    MAX_WICKETS_PER_INNINGS,
    state.wickets + delivery.wickets
  );
  const nextLegalBalls = state.legalBalls + (isLegal ? 1 : 0);

  const overCompleted = isLegal && nextLegalBalls % BALLS_PER_OVER === 0;
  const maxLegalBalls = state.oversPerInnings * BALLS_PER_OVER;
  const chasedTarget = state.target !== null && nextTotalRuns >= state.target;
  const allOut = nextWickets >= MAX_WICKETS_PER_INNINGS;
  const oversExhausted = nextLegalBalls >= maxLegalBalls;
  const inningsCompleted = allOut || oversExhausted || chasedTarget;
  const matchCompleted = state.target !== null && inningsCompleted;

  // Running runs determine mid-over strike swap:
  // - WIDE: exclude the 1-run wide penalty
  // - NO_BALL: bat runs swap strike (exclude 1-run no-ball penalty)
  // - NORMAL / BYE / LEG_BYE: total crossed runs swap strike
  const runningRuns =
    delivery.deliveryType === DeliveryType.WIDE
      ? Math.max(0, delivery.extraRuns - 1)
      : delivery.deliveryType === DeliveryType.NO_BALL
        ? delivery.runs
        : totalRunsDelta;

  let striker = state.striker;
  let nonStriker = state.nonStriker;
  let currentBowler = state.currentBowler;
  let nextBatterIndex = state.nextBatterIndex;
  let bowlerIndex = state.bowlerIndex;

  if (runningRuns % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  if (delivery.wickets > 0 && !allOut && nextBatterIndex < state.batterOrder.length) {
    const dismissed = delivery.wicketPlayer ?? state.striker;
    const incomingBatter = state.batterOrder[nextBatterIndex];
    nextBatterIndex += 1;
    if (dismissed === nonStriker) {
      nonStriker = incomingBatter;
    } else {
      striker = incomingBatter;
    }
  }

  if (overCompleted && !inningsCompleted) {
    [striker, nonStriker] = [nonStriker, striker];
    if (state.bowlerOrder.length > 0) {
      bowlerIndex = (bowlerIndex + 1) % state.bowlerOrder.length;
      currentBowler = state.bowlerOrder[bowlerIndex];
    }
  }

  const overs = getOversFromLegalBalls(nextLegalBalls);
  const runRate = calculateRunRate(nextTotalRuns, nextLegalBalls);
  const requiredRunRate = calculateRequiredRunRate(
    state.target,
    nextTotalRuns,
    nextLegalBalls,
    state.oversPerInnings
  );

  return {
    isLegal,
    overNumber,
    ballNumber,
    totalRunsDelta,
    extrasDelta,
    nextTotalRuns,
    nextWickets,
    nextLegalBalls,
    nextExtras,
    overCompleted,
    inningsCompleted,
    matchCompleted,
    runRate,
    requiredRunRate,
    overs,
    nextState: {
      ...state,
      totalRuns: nextTotalRuns,
      wickets: nextWickets,
      legalBalls: nextLegalBalls,
      extras: nextExtras,
      striker,
      nonStriker,
      currentBowler,
      nextBatterIndex,
      bowlerIndex,
    },
  };
}

function toPlayerId(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export interface DeriveInningsCardsOptions {
  inningsCompleted?: boolean;
  striker?: string | null;
  nonStriker?: string | null;
  currentBowler?: string | null;
  priorLegalBalls?: number;
  useLastDeliveryOver?: boolean;
}

export function deriveInningsCards(
  deliveries: ScoringDeliveryRecord[],
  options?: DeriveInningsCardsOptions
): {
  batting: BatterStatsDto[];
  bowling: BowlerStatsDto[];
  currentOverBalls: string[];
  oversTimeline: OverRunPointDto[];
  striker: string | null;
  nonStriker: string | null;
  currentBowler: string | null;
} {
  const batterMap = new Map<
    string,
    {
      name: string;
      runs: number;
      balls: number;
      fours: number;
      sixes: number;
      isOut: boolean;
      dismissalText?: string;
    }
  >();

  const bowlerMap = new Map<
    string,
    {
      name: string;
      legalBalls: number;
      runs: number;
      wickets: number;
      maidens: number;
    }
  >();

  const overTotals = new Map<
    number,
    { runs: number; wickets: number; legalBalls: number; bowlerRunsByOver: Map<string, { runs: number; legalBalls: number }> }
  >();

  const ensureBatter = (name: string) => {
    let row = batterMap.get(name);
    if (!row) {
      row = { name, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false };
      batterMap.set(name, row);
    }
    return row;
  };

  const ensureBowler = (name: string) => {
    let row = bowlerMap.get(name);
    if (!row) {
      row = { name, legalBalls: 0, runs: 0, wickets: 0, maidens: 0 };
      bowlerMap.set(name, row);
    }
    return row;
  };

  let lastOverNumber = 0;
  let lastBowler: string | null = null;
  let lastStriker: string | null = null;
  let lastNonStriker: string | null = null;
  let cumulativeLegalBalls = Math.max(0, options?.priorLegalBalls ?? 0);

  for (const d of deliveries) {
    const batter = ensureBatter(d.batter);
    if (d.nonStriker) ensureBatter(d.nonStriker);
    const bowler = ensureBowler(d.bowler);

    // Batter balls faced: excludes wides (per cricket laws, no-ball counts as faced).
    if (d.deliveryType !== DeliveryType.WIDE) {
      batter.balls += 1;
    }

    // Runs off the bat credit the batter.
    if (
      d.deliveryType === DeliveryType.NORMAL ||
      d.deliveryType === DeliveryType.NO_BALL
    ) {
      batter.runs += d.runs;
      if (d.runs === 4) batter.fours += 1;
      if (d.runs === 6) batter.sixes += 1;
    }

    // Bowler runs conceded exclude byes, leg-byes, and penalty runs.
    const bowlerRuns =
      d.deliveryType === DeliveryType.BYE ||
      d.deliveryType === DeliveryType.LEG_BYE ||
      d.deliveryType === DeliveryType.PENALTY
        ? 0
        : d.runs + d.extraRuns;
    bowler.runs += bowlerRuns;

    if (d.isLegal) {
      bowler.legalBalls += 1;
      cumulativeLegalBalls += 1;
    }

    // Run-outs are team wickets, not credited to the bowler.
    if (d.wickets > 0) {
      const dismissedName = d.wicketPlayer ?? d.batter;
      const dismissedBatter = ensureBatter(dismissedName);
      dismissedBatter.isOut = true;
      dismissedBatter.dismissalText = d.dismissalType ?? "out";

      const isRunOut = (d.dismissalType ?? "").toLowerCase().includes("run out");
      if (!isRunOut) {
        bowler.wickets += d.wickets;
      }
    }

    let overEntry = overTotals.get(d.overNumber);
    if (!overEntry) {
      overEntry = {
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        bowlerRunsByOver: new Map(),
      };
      overTotals.set(d.overNumber, overEntry);
    }
    overEntry.runs += d.runs + d.extraRuns;
    overEntry.wickets += d.wickets;
    if (d.isLegal) overEntry.legalBalls += 1;

    const br = overEntry.bowlerRunsByOver.get(d.bowler) ?? { runs: 0, legalBalls: 0 };
    br.runs += bowlerRuns;
    if (d.isLegal) br.legalBalls += 1;
    overEntry.bowlerRunsByOver.set(d.bowler, br);

    lastOverNumber = d.overNumber;

    // Derive post-delivery active striker, non-striker, and bowler using cricket laws.
    let nextStriker: string | null = d.batter;
    let nextNonStriker: string | null = d.nonStriker;
    let nextBowler: string | null = d.bowler;

    const runningRuns =
      d.deliveryType === DeliveryType.WIDE
        ? Math.max(0, d.extraRuns - 1)
        : d.deliveryType === DeliveryType.NO_BALL
          ? d.runs
          : d.runs + d.extraRuns;

    if (runningRuns % 2 === 1) {
      [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
    }

    if (d.wickets > 0) {
      const dismissed = d.wicketPlayer ?? d.batter;
      if (dismissed === nextStriker) {
        nextStriker = null;
      } else if (dismissed === nextNonStriker) {
        nextNonStriker = null;
      }
    }

    if (d.isLegal && cumulativeLegalBalls % BALLS_PER_OVER === 0) {
      [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
      // Over finished: the bowler who bowled this over is no longer the active bowler.
      nextBowler = null;
    }

    lastBowler = nextBowler;
    lastStriker = nextStriker;
    lastNonStriker = nextNonStriker;
  }

  if (options?.inningsCompleted) {
    lastStriker = null;
    lastNonStriker = null;
    lastBowler = null;
  } else if (options) {
    if (options.striker !== undefined) {
      lastStriker = options.striker;
    }
    if (options.nonStriker !== undefined) {
      lastNonStriker = options.nonStriker;
    }
    if (options.currentBowler !== undefined) {
      lastBowler = options.currentBowler;
    }
  }

  // Maiden overs: bowler completed 6 legal balls in an over conceding 0 runs.
  for (const overEntry of overTotals.values()) {
    for (const [bowlerName, stats] of overEntry.bowlerRunsByOver) {
      if (stats.legalBalls === BALLS_PER_OVER && stats.runs === 0) {
        const bowler = bowlerMap.get(bowlerName);
        if (bowler) bowler.maidens += 1;
      }
    }
  }

  const activeOverNumber =
    deliveries.length === 0
      ? 1
      : options?.useLastDeliveryOver
        ? lastOverNumber
        : cumulativeLegalBalls > 0 && cumulativeLegalBalls % BALLS_PER_OVER === 0
          ? lastOverNumber
          : Math.floor(cumulativeLegalBalls / BALLS_PER_OVER) + 1;

  const currentOverBalls = deliveries
    .filter((d) => d.overNumber === activeOverNumber)
    .map(formatCurrentOverChip);

  let cumulativeRuns = 0;
  let runningLegalBalls = 0;
  const oversTimeline: OverRunPointDto[] = [...overTotals.entries()]
    .sort(([a], [b]) => a - b)
    .map(([over, entry]) => {
      cumulativeRuns += entry.runs;
      runningLegalBalls += entry.legalBalls;
      return {
        over,
        runs: entry.runs,
        cumulativeRuns,
        runRate: calculateRunRate(cumulativeRuns, runningLegalBalls),
        wickets: entry.wickets,
      };
    });

  const batting: BatterStatsDto[] = [...batterMap.values()].map((b) => ({
    playerId: toPlayerId(b.name),
    name: b.name,
    runs: b.runs,
    balls: b.balls,
    fours: b.fours,
    sixes: b.sixes,
    strikeRate: b.balls > 0 ? Math.round(((b.runs * 100) / b.balls) * 10) / 10 : 0,
    isOnStrike: !b.isOut && lastStriker !== null && b.name === lastStriker,
    isOut: b.isOut,
    ...(b.dismissalText ? { dismissalText: b.dismissalText } : {}),
  }));

  const bowling: BowlerStatsDto[] = [...bowlerMap.values()].map((bw) => ({
    playerId: toPlayerId(bw.name),
    name: bw.name,
    overs: getOversFromLegalBalls(bw.legalBalls).display,
    maidens: bw.maidens,
    runs: bw.runs,
    wickets: bw.wickets,
    economy: calculateRunRate(bw.runs, bw.legalBalls),
    isCurrent: lastBowler !== null && bw.name === lastBowler,
  }));

  return {
    batting,
    bowling,
    currentOverBalls,
    oversTimeline,
    striker: lastStriker,
    nonStriker: lastNonStriker,
    currentBowler: lastBowler,
  };
}
