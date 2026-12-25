import { DeliveryType, MatchFormat } from "../generated/prisma/enums";
import type { DeliveryOutcomeInput } from "../services/cricket-scoring.service";

export const DEMO_MATCH_ID = "demo";

export const DEMO_MATCH_CONFIG = {
  id: DEMO_MATCH_ID,
  title: "Mumbai Mavericks vs Bengaluru Blazers",
  seriesName: "Krikbuzz Premier Showcase",
  format: MatchFormat.T20,
  homeTeamName: "Mumbai Mavericks",
  homeTeamCode: "MUM",
  awayTeamName: "Bengaluru Blazers",
  awayTeamCode: "BLR",
  venue: "Wankhede Stadium, Mumbai",
  oversPerInnings: 20,
  tossNote: "Mumbai Mavericks won the toss and elected to bat first",
} as const;

export const TEAM_ROSTERS: Record<string, { batters: string[]; bowlers: string[] }> = {
  "Mumbai Mavericks": {
    batters: [
      "R. Sharma",
      "I. Kishan",
      "S. Yadav",
      "T. Varma",
      "H. Pandya",
      "N. Dhir",
      "T. David",
      "M. Santner",
      "D. Chahar",
      "J. Bumrah",
      "T. Boult",
    ],
    bowlers: ["J. Bumrah", "T. Boult", "H. Pandya", "M. Santner", "D. Chahar"],
  },
  "Bengaluru Blazers": {
    batters: [
      "V. Kohli",
      "P. Salt",
      "R. Patidar",
      "L. Livingstone",
      "J. Sharma",
      "T. David",
      "K. Pandya",
      "B. Kumar",
      "J. Hazlewood",
      "Y. Dayal",
      "S. Sharma",
    ],
    bowlers: ["J. Hazlewood", "B. Kumar", "Y. Dayal", "K. Pandya", "S. Sharma"],
  },
};

const DISMISSAL_TYPES = [
  "caught",
  "bowled",
  "lbw",
  "caught behind",
  "run out",
] as const;

export function getRosterForTeam(teamName: string): {
  batters: string[];
  bowlers: string[];
} {
  return (
    TEAM_ROSTERS[teamName] ?? {
      batters: Array.from({ length: 11 }, (_, i) => `${teamName} Batter ${i + 1}`),
      bowlers: Array.from({ length: 5 }, (_, i) => `${teamName} Bowler ${i + 1}`),
    }
  );
}

/**
 * Generates a realistic weighted T20 delivery outcome using the supplied RNG.
 */
export function generateSimulatedDeliveryOutcome(
  striker: string,
  nonStriker: string,
  bowler: string,
  rng: () => number = Math.random
): DeliveryOutcomeInput {
  const roll = rng();

  if (roll < 0.28) {
    return {
      runs: 0,
      extraRuns: 0,
      wickets: 0,
      deliveryType: DeliveryType.NORMAL,
      batter: striker,
      nonStriker,
      bowler,
    };
  }
  if (roll < 0.56) {
    return {
      runs: 1,
      extraRuns: 0,
      wickets: 0,
      deliveryType: DeliveryType.NORMAL,
      batter: striker,
      nonStriker,
      bowler,
    };
  }
  if (roll < 0.67) {
    return {
      runs: 2,
      extraRuns: 0,
      wickets: 0,
      deliveryType: DeliveryType.NORMAL,
      batter: striker,
      nonStriker,
      bowler,
    };
  }
  if (roll < 0.69) {
    return {
      runs: 3,
      extraRuns: 0,
      wickets: 0,
      deliveryType: DeliveryType.NORMAL,
      batter: striker,
      nonStriker,
      bowler,
    };
  }
  if (roll < 0.81) {
    return {
      runs: 4,
      extraRuns: 0,
      wickets: 0,
      deliveryType: DeliveryType.NORMAL,
      batter: striker,
      nonStriker,
      bowler,
    };
  }
  if (roll < 0.88) {
    return {
      runs: 6,
      extraRuns: 0,
      wickets: 0,
      deliveryType: DeliveryType.NORMAL,
      batter: striker,
      nonStriker,
      bowler,
    };
  }
  if (roll < 0.915) {
    return {
      runs: 0,
      extraRuns: rng() < 0.85 ? 1 : 2,
      wickets: 0,
      deliveryType: DeliveryType.WIDE,
      batter: striker,
      nonStriker,
      bowler,
    };
  }
  if (roll < 0.935) {
    const batRoll = rng();
    const batRuns = batRoll < 0.5 ? 0 : batRoll < 0.8 ? 1 : 4;
    return {
      runs: batRuns,
      extraRuns: 1,
      wickets: 0,
      deliveryType: DeliveryType.NO_BALL,
      batter: striker,
      nonStriker,
      bowler,
    };
  }
  if (roll < 0.95) {
    return {
      runs: 0,
      extraRuns: rng() < 0.7 ? 1 : 2,
      wickets: 0,
      deliveryType: rng() < 0.5 ? DeliveryType.BYE : DeliveryType.LEG_BYE,
      batter: striker,
      nonStriker,
      bowler,
    };
  }

  const dismissalType =
    DISMISSAL_TYPES[Math.floor(rng() * DISMISSAL_TYPES.length)] ?? "caught";
  const wicketPlayer = dismissalType === "run out" && rng() < 0.3 ? nonStriker : striker;

  return {
    runs: 0,
    extraRuns: 0,
    wickets: 1,
    deliveryType: DeliveryType.NORMAL,
    batter: striker,
    nonStriker,
    bowler,
    wicketPlayer,
    dismissalType,
  };
}
