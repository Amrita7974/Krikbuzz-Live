"use client";

import { useState } from "react";
import Link from "next/link";
import { Lock, ShieldAlert, Target } from "lucide-react";
import toast from "react-hot-toast";
import { ROUTES } from "@/constants";
import { predictionService } from "@/services";
import { useAuthStore } from "@/store";
import type { ApiError, MatchDetail, Prediction, PredictionBucket } from "@/types";
import { cn, PREDICTION_BUCKETS } from "@/utils";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
} from "@/components/common";

interface PredictionsPanelProps {
  matchId: string;
  match?: MatchDetail | null;
  predictions: Prediction[];
  isLoading?: boolean;
  onSubmitted?: (prediction: Prediction) => void;
}

const BUCKET_META: Record<PredictionBucket, { label: string; helper: string }> = {
  "0-5": { label: "0–5 runs", helper: "Tight over" },
  "6-10": { label: "6–10 runs", helper: "Steady over" },
  "11+": { label: "11+ runs", helper: "Big over" },
};

function getCurrentInningsInfo(match?: MatchDetail | null): {
  inningsNumber: number;
  eligibleOver: number | null;
  isMatchClosed: boolean;
} {
  if (!match) {
    return { inningsNumber: 1, eligibleOver: 1, isMatchClosed: false };
  }
  const isMatchClosed =
    match.status === "completed" || match.status === "abandoned";
  const currentInnings = match.innings[match.innings.length - 1];
  const inningsNumber = currentInnings?.inningsNumber ?? 1;
  const eligibleOver =
    typeof match.predictionOpenOver === "number"
      ? match.predictionOpenOver
      : currentInnings
        ? currentInnings.balls > 0
          ? currentInnings.overs + 2
          : currentInnings.overs + 1
        : 1;
  return { inningsNumber, eligibleOver, isMatchClosed };
}

export function PredictionsPanel({
  matchId,
  match,
  predictions,
  isLoading = false,
  onSubmitted,
}: PredictionsPanelProps) {
  const user = useAuthStore((state) => state.user);
  const { inningsNumber, eligibleOver, isMatchClosed } =
    getCurrentInningsInfo(match);

  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>("6-10");
  const [manualInnings, setManualInnings] = useState<number | null>(null);
  const [manualOver, setManualOver] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const targetInnings =
    manualInnings !== null && manualInnings >= inningsNumber
      ? manualInnings
      : inningsNumber;
  const targetOver =
    manualOver !== null ? manualOver : (eligibleOver ?? 1);

  const existingForSelected = predictions.find(
    (p) => p.innings === targetInnings && p.over === targetOver
  );

  const isSelectedOverLocked =
    isMatchClosed ||
    eligibleOver === null ||
    targetInnings < inningsNumber ||
    (targetInnings === inningsNumber && targetOver < eligibleOver);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (isSelectedOverLocked) {
      setFormError("Predictions for this over are locked.");
      return;
    }

    setIsSubmitting(true);
    try {
      const saved = await predictionService.submitPrediction(matchId, {
        innings: targetInnings,
        over: targetOver,
        bucket: selectedBucket,
      });
      toast.success(
        `Prediction saved: ${saved.bucket} for Inn ${saved.innings}, Ov ${saved.over}`
      );
      onSubmitted?.(saved);
      setManualOver(saved.over + 1);
    } catch (error) {
      const apiError = error as ApiError;
      const message = apiError.message || "Unable to submit prediction.";
      setFormError(message);
      toast.error(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Target className="h-4 w-4 text-accent" aria-hidden="true" />
            Over-by-Over Prediction
          </CardTitle>
          {eligibleOver !== null && !isMatchClosed ? (
            <Badge variant="accent">Open: Inn {inningsNumber} · Ov {eligibleOver}</Badge>
          ) : (
            <Badge variant="warning">Locked</Badge>
          )}
        </CardHeader>
        <CardContent>
          {!user ? (
            <EmptyState
              icon={Lock}
              title="Sign in to predict overs"
              description="Log in with a fan account to lock in run buckets before each over begins."
              className="py-8"
              action={
                <Link
                  href={ROUTES.LOGIN}
                  className="inline-flex h-9 items-center rounded-lg bg-accent px-4 text-sm font-semibold text-canvas hover:bg-accent-hover transition-colors"
                >
                  Log in
                </Link>
              }
            />
          ) : user.role !== "fan" ? (
            <EmptyState
              icon={ShieldAlert}
              title="Fan accounts only"
              description="Administrator accounts cannot submit predictions. Sign in with a fan account to play."
              className="py-8"
            />
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {formError && (
                <div
                  role="alert"
                  className="rounded-lg border border-live/35 bg-live/10 px-3 py-2 text-xs text-red-300"
                >
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="pred-innings"
                    className="block text-xs font-medium text-text-secondary"
                  >
                    Innings
                  </label>
                  <input
                    id="pred-innings"
                    type="number"
                    min={inningsNumber}
                    max={inningsNumber + 1}
                    value={targetInnings}
                    onChange={(e) =>
                      setManualInnings(
                        Math.max(1, Number(e.target.value) || inningsNumber)
                      )
                    }
                    disabled={isSubmitting}
                    className="h-10 w-full rounded-lg border border-border bg-canvas px-3 font-mono text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  />
                </div>
                <div className="space-y-1.5">
                  <label
                    htmlFor="pred-over"
                    className="block text-xs font-medium text-text-secondary"
                  >
                    Over
                  </label>
                  <input
                    id="pred-over"
                    type="number"
                    min={1}
                    max={100}
                    value={targetOver}
                    onChange={(e) =>
                      setManualOver(Math.max(1, Number(e.target.value) || 1))
                    }
                    disabled={isSubmitting}
                    className="h-10 w-full rounded-lg border border-border bg-canvas px-3 font-mono text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-medium text-text-secondary">
                  Predicted runs in over
                </span>
                <div
                  role="radiogroup"
                  aria-label="Predicted run bucket"
                  className="grid grid-cols-3 gap-2"
                >
                  {PREDICTION_BUCKETS.map((bucket) => {
                    const active = selectedBucket === bucket;
                    return (
                      <button
                        key={bucket}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={isSubmitting || isSelectedOverLocked || Boolean(existingForSelected)}
                        onClick={() => setSelectedBucket(bucket)}
                        className={cn(
                          "rounded-lg border px-2 py-2.5 text-center transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
                          active
                            ? "border-accent bg-accent/15 text-green-300"
                            : "border-border bg-canvas text-text-secondary hover:border-border-strong hover:text-text-primary"
                        )}
                      >
                        <p className="font-mono text-sm font-bold">{bucket}</p>
                        <p className="mt-0.5 text-[10px] text-text-muted">
                          {BUCKET_META[bucket].helper}
                        </p>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-text-muted">
                  Exact bucket: <span className="text-accent font-medium">10 pts</span>{" "}
                  · Adjacent bucket: <span className="text-warning font-medium">3 pts</span>{" "}
                  · Miss: 0 pts
                </p>
              </div>

              {isSelectedOverLocked ? (
                <div className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-amber-200">
                  <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Over {targetOver} is locked because it has started or ended.</span>
                </div>
              ) : existingForSelected ? (
                <div className="rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-xs text-green-200">
                  Already submitted{" "}
                  <span className="font-mono font-bold">{existingForSelected.bucket}</span>{" "}
                  for Inn {targetInnings}, Ov {targetOver}.
                </div>
              ) : null}

              <Button
                type="submit"
                isLoading={isSubmitting}
                disabled={isSelectedOverLocked || Boolean(existingForSelected)}
                className="w-full"
              >
                {isSubmitting ? "Submitting..." : `Lock in ${selectedBucket}`}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card className="lg:col-span-3">
        <CardHeader>
          <CardTitle>Your Predictions</CardTitle>
          <Badge variant="neutral">{predictions.length} submitted</Badge>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <p className="py-8 text-center text-sm text-text-muted">
              Loading your predictions...
            </p>
          ) : predictions.length === 0 ? (
            <EmptyState
              icon={Target}
              title="No predictions yet"
              description="Submit a run bucket before an over begins to earn points when the 6th legal ball completes."
              className="py-8"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-text-muted">
                  <tr>
                    <th className="pb-3 font-medium">Over</th>
                    <th className="pb-3 text-right font-medium">Bucket</th>
                    <th className="pb-3 text-right font-medium">Points</th>
                    <th className="pb-3 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {predictions.map((item) => (
                    <tr key={item.id}>
                      <td className="py-3 font-mono text-text-primary tabular-nums whitespace-nowrap">
                        Inn {item.innings} · Ov {item.over}
                      </td>
                      <td className="py-3 text-right font-mono font-semibold text-text-primary tabular-nums">
                        {item.bucket}
                      </td>
                      <td className="py-3 text-right font-mono font-semibold text-accent tabular-nums">
                        {item.points ?? "—"}
                      </td>
                      <td className="py-3 text-right">
                        <Badge
                          variant={
                            item.status === "scored"
                              ? "accent"
                              : item.status === "locked"
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {item.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
