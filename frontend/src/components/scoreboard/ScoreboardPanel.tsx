"use client";

import { Activity, BarChart3 } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { MatchDetail } from "@/types";
import { formatOvers, formatRunRate, formatScore } from "@/utils";
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
} from "@/components/common";

interface ScoreboardPanelProps {
  match: MatchDetail;
}

export function ScoreboardPanel({ match }: ScoreboardPanelProps) {
  const latestInnings = match.innings[match.innings.length - 1];
  const timeline = latestInnings?.oversTimeline ?? [];

  if (!latestInnings && match.batting.length === 0 && match.bowling.length === 0) {
    return (
      <EmptyState
        icon={Activity}
        title="Scoreboard awaiting match data"
        description="Live batting, bowling, current over balls, and over-by-over run progression will appear here once the match feed starts."
      />
    );
  }

  return (
    <div className="space-y-6">
      {latestInnings && (
        <Card>
          <CardContent className="p-5 sm:p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-text-muted">
                  Innings {latestInnings.inningsNumber}
                </p>
                <div className="mt-1 flex items-baseline gap-3">
                  <span className="font-mono text-4xl font-bold tracking-tight text-text-primary tabular-nums sm:text-5xl">
                    {formatScore(latestInnings.runs, latestInnings.wickets)}
                  </span>
                  <span className="font-mono text-lg text-text-secondary tabular-nums">
                    ({formatOvers(latestInnings.overs, latestInnings.balls)} ov)
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-sm">
                <div className="rounded-lg border border-border bg-canvas px-3 py-2">
                  <p className="text-xs text-text-muted">CRR</p>
                  <p className="font-mono font-semibold text-accent tabular-nums">
                    {formatRunRate(latestInnings.runRate)}
                  </p>
                </div>
                {typeof latestInnings.requiredRunRate === "number" && (
                  <div className="rounded-lg border border-border bg-canvas px-3 py-2">
                    <p className="text-xs text-text-muted">RRR</p>
                    <p className="font-mono font-semibold text-warning tabular-nums">
                      {formatRunRate(latestInnings.requiredRunRate)}
                    </p>
                  </div>
                )}
                {typeof latestInnings.target === "number" && (
                  <div className="rounded-lg border border-border bg-canvas px-3 py-2">
                    <p className="text-xs text-text-muted">Target</p>
                    <p className="font-mono font-semibold text-text-primary tabular-nums">
                      {latestInnings.target}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {match.currentOverBalls.length > 0 && (
              <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-border pt-4">
                <span className="mr-1 text-xs font-medium uppercase tracking-wider text-text-muted">
                  This Over
                </span>
                {match.currentOverBalls.map((ball, index) => (
                  <span
                    key={`${ball}-${index}`}
                    className={
                      ball === "W"
                        ? "inline-flex h-8 w-8 items-center justify-center rounded-full border border-live/40 bg-live/15 font-mono text-xs font-bold text-red-400"
                        : ball === "4"
                          ? "inline-flex h-8 w-8 items-center justify-center rounded-full border border-info/40 bg-info/15 font-mono text-xs font-bold text-sky-300"
                          : ball === "6"
                            ? "inline-flex h-8 w-8 items-center justify-center rounded-full border border-accent/40 bg-accent/15 font-mono text-xs font-bold text-green-400"
                            : "inline-flex h-8 w-8 items-center justify-center rounded-full border border-border bg-surface-elevated font-mono text-xs font-medium text-text-primary"
                    }
                  >
                    {ball}
                  </span>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle>Batting</CardTitle>
            <Badge variant="neutral">{match.batting.length} batters</Badge>
          </CardHeader>
          <div className="overflow-x-auto">
            {match.batting.length === 0 ? (
              <div className="p-6 text-sm text-text-muted">
                No batting card updates yet.
              </div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-canvas/60 text-xs uppercase text-text-muted">
                  <tr>
                    <th className="px-5 py-3 font-medium">Batter</th>
                    <th className="px-3 py-3 text-right font-medium">R</th>
                    <th className="px-3 py-3 text-right font-medium">B</th>
                    <th className="px-3 py-3 text-right font-medium">4s</th>
                    <th className="px-3 py-3 text-right font-medium">6s</th>
                    <th className="px-5 py-3 text-right font-medium">SR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {match.batting.map((batter) => (
                    <tr key={batter.playerId} className="hover:bg-surface-elevated/40">
                      <td className="px-5 py-3">
                        <p className="whitespace-nowrap font-medium text-text-primary">
                          {batter.name}
                          {batter.isOnStrike ? " *" : ""}
                        </p>
                        {batter.dismissalText && (
                          <p className="text-xs text-text-muted">{batter.dismissalText}</p>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold text-text-primary tabular-nums">
                        {batter.runs}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-text-secondary tabular-nums">
                        {batter.balls}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-text-secondary tabular-nums">
                        {batter.fours}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-text-secondary tabular-nums">
                        {batter.sixes}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-text-secondary tabular-nums">
                        {batter.strikeRate.toFixed(1)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle>Bowling</CardTitle>
            <Badge variant="neutral">{match.bowling.length} bowlers</Badge>
          </CardHeader>
          <div className="overflow-x-auto">
            {match.bowling.length === 0 ? (
              <div className="p-6 text-sm text-text-muted">
                No bowling figures yet.
              </div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border bg-canvas/60 text-xs uppercase text-text-muted">
                  <tr>
                    <th className="px-5 py-3 font-medium">Bowler</th>
                    <th className="px-3 py-3 text-right font-medium">O</th>
                    <th className="px-3 py-3 text-right font-medium">M</th>
                    <th className="px-3 py-3 text-right font-medium">R</th>
                    <th className="px-3 py-3 text-right font-medium">W</th>
                    <th className="px-5 py-3 text-right font-medium">Econ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {match.bowling.map((bowler) => (
                    <tr key={bowler.playerId} className="hover:bg-surface-elevated/40">
                      <td className="whitespace-nowrap px-5 py-3 font-medium text-text-primary">
                        {bowler.name}
                        {bowler.isCurrent ? " *" : ""}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-text-secondary tabular-nums">
                        {bowler.overs}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-text-secondary tabular-nums">
                        {bowler.maidens}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-text-secondary tabular-nums">
                        {bowler.runs}
                      </td>
                      <td className="px-3 py-3 text-right font-mono font-semibold text-accent tabular-nums">
                        {bowler.wickets}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-text-secondary tabular-nums">
                        {bowler.economy.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-accent" aria-hidden="true" />
            Runs Per Over
          </CardTitle>
          <Badge variant="neutral">Live chart</Badge>
        </CardHeader>
        <CardContent>
          {timeline.length === 0 ? (
            <p className="py-8 text-center text-sm text-text-muted">
              Over-by-over run chart renders once completed overs are received from the API.
            </p>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={timeline}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1d2b44" vertical={false} />
                  <XAxis
                    dataKey="over"
                    stroke="#64748b"
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    stroke="#64748b"
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "#0d1524",
                      borderColor: "#1d2b44",
                      borderRadius: "8px",
                      color: "#f1f5f9",
                      fontSize: "12px",
                    }}
                  />
                  <Bar
                    dataKey="runs"
                    fill="#22c55e"
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
