"use client";

import { AlertCircle, ClipboardList, Sparkles, Trophy } from "lucide-react";
import type { InningsSummary } from "@/types";
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Skeleton,
} from "@/components/common";

interface InningsSummaryPanelProps {
  summaries: InningsSummary[];
  isLoading: boolean;
  error: string | null;
  aiAvailable: boolean | null;
  message: string | null;
  onRetry?: () => void;
}

export function InningsSummaryPanel({
  summaries,
  isLoading,
  error,
  aiAvailable,
  message,
  onRetry,
}: InningsSummaryPanelProps) {
  if (isLoading) {
    return (
      <Card className="p-5 space-y-4" aria-label="Loading innings summaries">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-16 w-full" />
        <div className="grid gap-3 sm:grid-cols-3">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      </Card>
    );
  }

  if (error) {
    return (
      <ErrorState
        title="Innings summaries unavailable"
        message={error}
        onRetry={onRetry}
      />
    );
  }

  return (
    <div className="space-y-4">
      {(aiAvailable === false || message) && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-border bg-surface px-4 py-3 text-xs text-text-secondary"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          <p>
            {message ||
              "AI innings summaries are unavailable because GEMINI_API_KEY is not configured."}
          </p>
        </div>
      )}

      {summaries.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No completed innings summaries yet"
          description={
            aiAvailable === false
              ? "Configure GEMINI_API_KEY on the backend to generate factual AI summaries once an innings completes."
              : "A grounded AI summary with 3 key highlights will be saved automatically after each innings finishes."
          }
        />
      ) : (
        summaries.map((summary) => (
          <Card key={summary.id} className="overflow-hidden">
            <CardHeader className="flex-wrap gap-2">
              <CardTitle className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
                Innings {summary.inningsNumber}: {summary.battingTeam} vs{" "}
                {summary.bowlingTeam}
              </CardTitle>
              <Badge variant="accent">AI Summary</Badge>
            </CardHeader>

            <CardContent className="space-y-5 p-5">
              <p className="text-sm leading-relaxed text-text-primary">
                {summary.overview}
              </p>

              <section aria-label={`Innings ${summary.inningsNumber} highlights`}>
                <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-text-muted">
                  3 Key Highlights
                </h3>
                <ol className="grid gap-3 sm:grid-cols-3">
                  {summary.highlights.slice(0, 3).map((highlight, index) => (
                    <li
                      key={index}
                      className="rounded-lg border border-border bg-canvas/70 p-3.5 text-sm leading-snug text-text-secondary"
                    >
                      <span className="mb-1 inline-block font-mono text-xs font-semibold text-accent">
                        0{index + 1}
                      </span>
                      <p className="text-text-primary">{highlight}</p>
                    </li>
                  ))}
                </ol>
              </section>

              <div className="grid gap-4 md:grid-cols-2">
                {summary.keyEvents.length > 0 && (
                  <section>
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-muted">
                      Key Scoring Events
                    </h3>
                    <ul className="space-y-1.5 text-sm text-text-secondary">
                      {summary.keyEvents.map((ev, index) => (
                        <li
                          key={index}
                          className="rounded-md border border-border/70 bg-canvas/50 px-3 py-2"
                        >
                          {ev}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <div className="space-y-4">
                  {summary.topBatting && (
                    <section>
                      <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-text-muted">
                        <Trophy className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                        Top Batting Performance
                      </h3>
                      <div className="rounded-lg border border-accent/30 bg-accent-soft px-4 py-3 text-sm">
                        <p className="font-semibold text-text-primary">
                          {summary.topBatting.batterName}
                        </p>
                        <p className="mt-1 font-mono text-xs text-text-secondary tabular-nums">
                          {summary.topBatting.runs} runs ({summary.topBatting.balls} balls) ·{" "}
                          {summary.topBatting.fours} fours · {summary.topBatting.sixes} sixes ·
                          SR {summary.topBatting.strikeRate}
                        </p>
                      </div>
                    </section>
                  )}

                  {summary.wicketsSummary.length > 0 && (
                    <section>
                      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-muted">
                        Important Wickets
                      </h3>
                      <ul className="space-y-1.5 text-sm text-text-secondary">
                        {summary.wicketsSummary.map((wicket, index) => (
                          <li
                            key={index}
                            className="rounded-md border border-border/70 bg-canvas/50 px-3 py-2"
                          >
                            {wicket}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}
