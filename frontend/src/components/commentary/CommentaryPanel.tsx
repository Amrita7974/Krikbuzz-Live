"use client";

import { MessageSquareText } from "lucide-react";
import type { BallOutcome, CommentaryEntry } from "@/types";
import { formatClockTime } from "@/utils";
import {
  Badge,
  Card,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Skeleton,
  type BadgeVariant,
} from "@/components/common";

interface CommentaryPanelProps {
  entries: CommentaryEntry[];
  isLoading: boolean;
  error: string | null;
  onRetry?: () => void;
}

const outcomeBadgeMap: Record<BallOutcome, { label: string; variant: BadgeVariant }> = {
  dot: { label: "0", variant: "neutral" },
  run: { label: "R", variant: "neutral" },
  four: { label: "4", variant: "info" },
  six: { label: "6", variant: "accent" },
  wicket: { label: "W", variant: "danger" },
  wide: { label: "WD", variant: "warning" },
  noball: { label: "NB", variant: "warning" },
  bye: { label: "B", variant: "neutral" },
  legbye: { label: "LB", variant: "neutral" },
};

export function CommentaryPanel({
  entries,
  isLoading,
  error,
  onRetry,
}: CommentaryPanelProps) {
  if (isLoading) {
    return (
      <Card className="p-5 space-y-4" aria-label="Loading commentary">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="flex gap-4">
            <Skeleton className="h-7 w-12 shrink-0" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-1/3" />
              <Skeleton className="h-4 w-full" />
            </div>
          </div>
        ))}
      </Card>
    );
  }

  if (error) {
    return <ErrorState title="Commentary unavailable" message={error} onRetry={onRetry} />;
  }

  if (entries.length === 0) {
    return (
      <EmptyState
        icon={MessageSquareText}
        title="No ball-by-ball commentary yet"
        description="Deliveries streamed over WebSockets and fetched from the commentary API will appear here in real time."
      />
    );
  }

  return (
    <Card className="overflow-hidden">
      <CardHeader>
        <CardTitle>Ball-by-Ball Commentary</CardTitle>
        <Badge variant="neutral">{entries.length} events</Badge>
      </CardHeader>
      <ul className="divide-y divide-border" aria-live="polite">
        {entries.map((entry) => {
          const outcomeMeta = outcomeBadgeMap[entry.outcome];
          const badgeLabel =
            entry.outcome === "run" ? String(entry.runsScored) : outcomeMeta.label;

          return (
            <li
              key={entry.id}
              className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-start sm:gap-4"
            >
              <div className="flex items-center gap-2 sm:w-28 sm:shrink-0">
                <span className="font-mono text-xs font-semibold text-text-secondary tabular-nums">
                  {entry.ballLabel}
                </span>
                <Badge variant={outcomeMeta.variant}>{badgeLabel}</Badge>
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm leading-relaxed text-text-primary">
                  {entry.text}
                </p>
                <p className="mt-1 text-xs text-text-muted">
                  {entry.bowlerName} to {entry.batterName}
                  {entry.timestamp ? ` · ${formatClockTime(entry.timestamp)}` : ""}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
