import { PredictionBucket } from "../generated/prisma/enums";

export const PREDICTION_BUCKETS = ["0-5", "6-10", "11+"] as const;
export type ApiPredictionBucket = (typeof PREDICTION_BUCKETS)[number];

export const EXACT_PREDICTION_POINTS = 10;
export const ADJACENT_PREDICTION_POINTS = 3;
export const WRONG_PREDICTION_POINTS = 0;

export function toDbPredictionBucket(
  bucket: ApiPredictionBucket
): PredictionBucket {
  switch (bucket) {
    case "0-5":
      return PredictionBucket.ZERO_TO_FIVE;
    case "6-10":
      return PredictionBucket.SIX_TO_TEN;
    case "11+":
      return PredictionBucket.ELEVEN_PLUS;
  }
}

export function toApiPredictionBucket(
  bucket: PredictionBucket
): ApiPredictionBucket {
  switch (bucket) {
    case PredictionBucket.ZERO_TO_FIVE:
      return "0-5";
    case PredictionBucket.SIX_TO_TEN:
      return "6-10";
    case PredictionBucket.ELEVEN_PLUS:
      return "11+";
  }
}

export function getBucketIndex(bucket: ApiPredictionBucket): number {
  return PREDICTION_BUCKETS.indexOf(bucket);
}

export function resolveBucketFromRuns(overRuns: number): ApiPredictionBucket {
  const safeRuns = Math.max(0, Math.trunc(overRuns));
  if (safeRuns <= 5) return "0-5";
  if (safeRuns <= 10) return "6-10";
  return "11+";
}

/**
 * Bucket ordering: "0-5" (0) -> "6-10" (1) -> "11+" (2).
 * - Exact match: 10 points
 * - Adjacent bucket (distance === 1): 3 points
 * - Otherwise (e.g. "0-5" vs "11+"): 0 points
 */
export function calculatePredictionPoints(
  predicted: ApiPredictionBucket,
  actualOverRuns: number
): { actualBucket: ApiPredictionBucket; points: 10 | 3 | 0 } {
  const actualBucket = resolveBucketFromRuns(actualOverRuns);
  const distance = Math.abs(
    getBucketIndex(predicted) - getBucketIndex(actualBucket)
  );

  if (distance === 0) {
    return { actualBucket, points: EXACT_PREDICTION_POINTS };
  }
  if (distance === 1) {
    return { actualBucket, points: ADJACENT_PREDICTION_POINTS };
  }
  return { actualBucket, points: WRONG_PREDICTION_POINTS };
}

export interface OverEligibilityInput {
  matchStatus: string;
  currentInnings: number;
  currentOver: number;
  currentBall: number;
  oversPerInnings: number;
  targetInnings: number;
  targetOver: number;
  targetOverHasDeliveries: boolean;
  isDemoMatch?: boolean;
}

export type OverEligibilityResult =
  | { open: true }
  | { open: false; statusCode: 400 | 409; code: string; reason: string };

/**
 * Authoritative server-side check ensuring predictions are submitted ONLY before
 * the target over starts (never trusting frontend state).
 */
export function checkOverPredictionEligibility(
  input: OverEligibilityInput
): OverEligibilityResult {
  if (
    input.matchStatus === "COMPLETED" ||
    input.matchStatus === "ABANDONED"
  ) {
    return {
      open: false,
      statusCode: 409,
      code: "MATCH_CLOSED",
      reason: "Predictions are closed because this match has ended.",
    };
  }

  if (input.targetOver < 1 || input.targetOver > input.oversPerInnings) {
    return {
      open: false,
      statusCode: 400,
      code: "INVALID_OVER",
      reason: `Over must be between 1 and ${input.oversPerInnings}.`,
    };
  }

  const maxAllowedInnings = input.isDemoMatch
    ? input.currentInnings + 1
    : Math.max(2, input.currentInnings);

  if (input.targetInnings < 1 || input.targetInnings > maxAllowedInnings) {
    return {
      open: false,
      statusCode: 400,
      code: "INVALID_INNINGS",
      reason: `Innings must be between 1 and ${maxAllowedInnings}.`,
    };
  }

  if (input.targetInnings < input.currentInnings) {
    return {
      open: false,
      statusCode: 409,
      code: "OVER_LOCKED",
      reason: "Predictions are locked because this innings has finished.",
    };
  }

  if (input.targetInnings === input.currentInnings) {
    if (input.targetOver < input.currentOver) {
      return {
        open: false,
        statusCode: 409,
        code: "OVER_LOCKED",
        reason: `Predictions for over ${input.targetOver} are locked because it has already finished.`,
      };
    }

    if (
      input.targetOver === input.currentOver &&
      (input.currentBall > 0 || input.targetOverHasDeliveries)
    ) {
      return {
        open: false,
        statusCode: 409,
        code: "OVER_LOCKED",
        reason: `Predictions for over ${input.targetOver} are locked because the over has already started.`,
      };
    }
  }

  return { open: true };
}
