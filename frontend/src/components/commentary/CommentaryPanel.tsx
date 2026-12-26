"use client";

import { useState } from "react";
import { AlertCircle, MessageSquareText, Sparkles } from "lucide-react";
import type { BallOutcome, CommentaryEntry } from "@/types";
import { formatClockTime } from "@/utils";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Skeleton,
  type BadgeVariant,
} from "@/components/common";

export const COMMENTARY_PAGE_SIZE = 30;

interface CommentaryPanelProps {
  entries: CommentaryEntry[];
  isLoading: boolean;
  error: string | null;
  aiAvailable?: boolean | null;
  aiMessage?: string | null;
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
  aiAvailable,
  aiMessage,
  onRetry,
}: CommentaryPanelProps) {
  const [visibleCount, setVisibleCount] = useState(COMMENTARY_PAGE_SIZE);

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

  const visibleEntries = entries.slice(0, visibleCount);
  const remainingCount = Math.max(0, entries.length - visibleEntries.length);

  // Group chronologically (newest innings first, newest delivery first inside each group).
  const inningsGroups: Array<{
    inningsNumber: number;
    items: CommentaryEntry[];
  }> = [];
  for (const entry of visibleEntries) {
    const lastGroup = inningsGroups[inningsGroups.length - 1];
    if (lastGroup && lastGroup.inningsNumber === entry.inningsNumber) {
      lastGroup.items.push(entry);
    } else {
      inningsGroups.push({
        inningsNumber: entry.inningsNumber,
        items: [entry],
      });
    }
  }

  return (
    <Card className="overflow-hidden">
      <CardHeader className="flex-wrap gap-2">
        <CardTitle>Ball-by-Ball Feed &amp; Commentary</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          {aiAvailable === true && (
            <Badge variant="accent">
              <Sparkles className="mr-1 h-3 w-3" aria-hidden="true" />
              AI Active
            </Badge>
          )}
          {aiAvailable === false && (
            <Badge variant="warning">AI Unavailable</Badge>
          )}
          <Badge variant="neutral">
            {remainingCount > 0
              ? `${visibleEntries.length} of ${entries.length} loaded`
              : `${entries.length} events`}
          </Badge>
        </div>
      </CardHeader>

      {aiAvailable === false && (
        <div
          role="status"
          className="flex items-start gap-2.5 border-b border-border bg-canvas/60 px-5 py-3 text-xs text-text-secondary"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
          <p>
            {aiMessage ||
              "Live AI commentary is unavailable because GEMINI_API_KEY is not configured. Factual persisted ball events continue streaming normally."}
          </p>
        </div>
      )}

      {entries.length === 0 ? (
        <div className="p-6">
          <EmptyState
            icon={MessageSquareText}
            title="No ball-by-ball events yet"
            description="Committed deliveries streamed over WebSockets will appear here in real time."
            className="border-0 bg-transparent"
          />
        </div>
      ) : (
        <>
          <div aria-live="polite">
            {inningsGroups.map((group) => (
              <section
                key={group.inningsNumber}
                aria-label={`Innings ${group.inningsNumber} commentary`}
              >
                <div className="border-y border-border bg-canvas/70 px-5 py-2 text-xs font-semibold uppercase tracking-wider text-text-muted">
                  Innings {group.inningsNumber}
                </div>
                <ul className="divide-y divide-border">
                  {group.items.map((entry) => {
                    const outcomeMeta = outcomeBadgeMap[entry.outcome];
                    const badgeLabel =
                      entry.outcome === "run"
                        ? String(entry.runsScored)
                        : outcomeMeta.label;
                    const hasAiText = Boolean(entry.aiText);

                    return (
                      <li
                        key={entry.id}
                        className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-start sm:gap-4"
                      >
                        <div className="flex items-center gap-2 sm:w-28 sm:shrink-0">
                          <span className="font-mono text-xs font-semibold text-text-secondary tabular-nums">
                            {entry.ballLabel}
                          </span>
                          <Badge variant={outcomeMeta.variant}>
                            {badgeLabel}
                          </Badge>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm leading-relaxed text-text-primary">
                            {hasAiText ? entry.aiText : entry.text}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                            <span>
                              {entry.bowlerName} to {entry.batterName}
                              {entry.timestamp
                                ? ` · ${formatClockTime(entry.timestamp)}`
                                : ""}
                            </span>
                            {hasAiText && <Badge variant="accent">AI</Badge>}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>

          {(remainingCount > 0 || visibleCount > COMMENTARY_PAGE_SIZE) && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-canvas/40 px-5 py-3">
              {remainingCount > 0 ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setVisibleCount((prev) => prev + COMMENTARY_PAGE_SIZE)
                  }
                >
                  Show earlier ({Math.min(COMMENTARY_PAGE_SIZE, remainingCount)} of{" "}
                  {remainingCount} more)
                </Button>
              ) : (
                <span className="text-xs text-text-muted">
                  Showing all {entries.length} loaded deliveries.
                </span>
              )}
              {visibleCount > COMMENTARY_PAGE_SIZE && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setVisibleCount(COMMENTARY_PAGE_SIZE)}
                >
                  Show latest {COMMENTARY_PAGE_SIZE}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </Card>
  );
}
