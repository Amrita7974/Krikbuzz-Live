"use client";

import { Trophy } from "lucide-react";
import type { LeaderboardEntry } from "@/types";
import {
  Badge,
  Card,
  CardHeader,
  CardTitle,
  EmptyState,
  ErrorState,
  Skeleton,
} from "@/components/common";

interface LeaderboardPanelProps {
  entries: LeaderboardEntry[];
  isLoading: boolean;
  error: string | null;
  onRetry?: () => void;
}

export function LeaderboardPanel({
  entries,
  isLoading,
  error,
  onRetry,
}: LeaderboardPanelProps) {
  if (isLoading) {
    return (
      <Card className="p-5 space-y-3" aria-label="Loading leaderboard">
        {Array.from({ length: 5 }).map((_, index) => (
          <Skeleton key={index} className="h-10 w-full" />
        ))}
      </Card>
    );
  }

  if (error) {
    return <ErrorState title="Leaderboard unavailable" message={error} onRetry={onRetry} />;
  }

  if (entries.length === 0) {
    return (
      <EmptyState
        icon={Trophy}
        title="Leaderboard is waiting for scored overs"
        description="Once fans submit predictions and overs complete, live rankings and accuracy metrics will update automatically."
      />
    );
  }

  return (
    <Card className="overflow-hidden">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-accent" aria-hidden="true" />
          Live Prediction Leaderboard
        </CardTitle>
        <Badge variant="accent">{entries.length} ranked</Badge>
      </CardHeader>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-canvas/60 text-xs uppercase text-text-muted">
            <tr>
              <th className="px-5 py-3 font-medium">Rank</th>
              <th className="px-3 py-3 font-medium">Player</th>
              <th className="px-3 py-3 text-right font-medium">Points</th>
              <th className="px-3 py-3 text-right font-medium">Exact Hits</th>
              <th className="px-5 py-3 text-right font-medium">Accuracy</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {entries.map((entry) => (
              <tr key={entry.userId} className="hover:bg-surface-elevated/40">
                <td className="px-5 py-3 font-mono font-semibold text-text-secondary tabular-nums">
                  #{entry.rank}
                </td>
                <td className="px-3 py-3 font-medium text-text-primary">
                  {entry.userName}
                </td>
                <td className="px-3 py-3 text-right font-mono font-semibold text-accent tabular-nums">
                  {entry.totalPoints}
                </td>
                <td className="px-3 py-3 text-right font-mono text-text-secondary tabular-nums">
                  {entry.exactHits}/{entry.predictionsCount}
                </td>
                <td className="px-5 py-3 text-right font-mono text-text-secondary tabular-nums">
                  {entry.accuracyPercent.toFixed(1)}%
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
