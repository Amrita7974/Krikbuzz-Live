"use client";

import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Lock, Target } from "lucide-react";
import toast from "react-hot-toast";
import { ROUTES } from "@/constants";
import { predictionService } from "@/services";
import { useAuthStore } from "@/store";
import type { ApiError, Prediction } from "@/types";
import { predictionSchema, type PredictionFormValues } from "@/utils";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
} from "@/components/common";

interface PredictionsPanelProps {
  matchId: string;
  currentOver?: number;
  predictions: Prediction[];
  onSubmitted?: (prediction: Prediction) => void;
}

export function PredictionsPanel({
  matchId,
  currentOver,
  predictions,
  onSubmitted,
}: PredictionsPanelProps) {
  const user = useAuthStore((state) => state.user);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<PredictionFormValues>({
    resolver: zodResolver(predictionSchema),
    defaultValues: {
      inningsNumber: 1,
      overNumber: currentOver ?? 1,
      predictedRuns: 8,
    },
  });

  const onSubmit = async (values: PredictionFormValues) => {
    try {
      const saved = await predictionService.submitPrediction(matchId, values);
      toast.success(`Prediction saved for over ${values.overNumber}`);
      onSubmitted?.(saved);
      reset({ ...values, overNumber: values.overNumber + 1 });
    } catch (error) {
      const apiError = error as ApiError;
      toast.error(apiError.message || "Unable to submit prediction.");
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
        </CardHeader>
        <CardContent>
          {!user ? (
            <EmptyState
              icon={Lock}
              title="Sign in to predict overs"
              description="Create a fan account or log in to lock in run predictions before each over starts."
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
          ) : (
            <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
              <Input
                label="Innings"
                type="number"
                min={1}
                max={4}
                error={errors.inningsNumber?.message}
                {...register("inningsNumber", { valueAsNumber: true })}
              />
              <Input
                label="Over number"
                type="number"
                min={1}
                max={100}
                error={errors.overNumber?.message}
                {...register("overNumber", { valueAsNumber: true })}
              />
              <Input
                label="Predicted runs"
                type="number"
                min={0}
                max={36}
                helperText="Whole number between 0 and 36."
                error={errors.predictedRuns?.message}
                {...register("predictedRuns", { valueAsNumber: true })}
              />
              <Button type="submit" isLoading={isSubmitting} className="w-full">
                Submit prediction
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
          {predictions.length === 0 ? (
            <EmptyState
              icon={Target}
              title="No predictions yet"
              description="Your submitted over-by-over run predictions and awarded points will be tracked here."
              className="py-8"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-text-muted">
                  <tr>
                    <th className="pb-3 font-medium">Over</th>
                    <th className="pb-3 text-right font-medium">Predicted</th>
                    <th className="pb-3 text-right font-medium">Actual</th>
                    <th className="pb-3 text-right font-medium">Points</th>
                    <th className="pb-3 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {predictions.map((item) => (
                    <tr key={item.id}>
                      <td className="py-3 font-mono text-text-primary tabular-nums">
                        Inn {item.inningsNumber} · Ov {item.overNumber}
                      </td>
                      <td className="py-3 text-right font-mono text-text-primary tabular-nums">
                        {item.predictedRuns}
                      </td>
                      <td className="py-3 text-right font-mono text-text-secondary tabular-nums">
                        {item.actualRuns ?? "—"}
                      </td>
                      <td className="py-3 text-right font-mono font-semibold text-accent tabular-nums">
                        {item.pointsAwarded ?? "—"}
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
