import Link from "next/link";
import { ArrowUpRight, MapPin } from "lucide-react";
import { ROUTES } from "@/constants";
import type { InningsScore, MatchStatus, MatchSummary } from "@/types";
import { formatMatchDateTime, formatOvers, formatScore } from "@/utils";
import { Badge, Card, type BadgeVariant } from "@/components/common";

interface MatchCardProps {
  match: MatchSummary;
}

const statusMeta: Record<
  MatchStatus,
  { label: string; variant: BadgeVariant; pulse?: boolean }
> = {
  live: { label: "LIVE", variant: "live", pulse: true },
  upcoming: { label: "Upcoming", variant: "warning" },
  completed: { label: "Completed", variant: "neutral" },
  abandoned: { label: "Abandoned", variant: "danger" },
};

function getCurrentCycleInnings(innings: InningsScore[]): InningsScore[] {
  if (innings.length <= 2) {
    return innings;
  }
  const sorted = [...innings].sort((a, b) => a.inningsNumber - b.inningsNumber);
  const latest = sorted[sorted.length - 1];
  // In looping showcase matches (odd = 1st innings of a new match, even = chase),
  // only pair the current cycle so a completed prior match's score isn't shown beside the new one.
  if (latest.inningsNumber % 2 === 1) {
    return [latest];
  }
  const previous = sorted.find(
    (item) => item.inningsNumber === latest.inningsNumber - 1
  );
  return previous ? [previous, latest] : [latest];
}

function findTeamInnings(
  innings: InningsScore[],
  teamId: string
): InningsScore | undefined {
  return [...innings].reverse().find((item) => item.battingTeamId === teamId);
}

export function MatchCard({ match }: MatchCardProps) {
  const status = statusMeta[match.status];
  const cycleInnings = getCurrentCycleInnings(match.innings);
  const homeInnings = findTeamInnings(cycleInnings, match.homeTeam.id);
  const awayInnings = findTeamInnings(cycleInnings, match.awayTeam.id);

  return (
    <Link
      href={ROUTES.MATCH(match.id)}
      className="group block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-xl"
    >
      <Card className="h-full p-5 transition-colors duration-150 hover:border-border-strong hover:bg-surface-elevated/40">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-text-muted">
              {match.seriesName} · {match.format}
            </p>
            <h3 className="mt-1 truncate text-sm font-semibold text-text-primary">
              {match.title}
            </h3>
          </div>
          <Badge variant={status.variant} pulse={status.pulse}>
            {status.label}
          </Badge>
        </div>

        <div className="mt-4 space-y-2.5">
          {[
            { team: match.homeTeam, innings: homeInnings },
            { team: match.awayTeam, innings: awayInnings },
          ].map(({ team, innings }) => (
            <div key={team.id} className="flex items-center justify-between gap-3">
              <span className="truncate text-sm font-medium text-text-primary">
                {team.shortName}
                <span className="ml-2 text-xs font-normal text-text-muted">
                  {team.name}
                </span>
              </span>
              {innings ? (
                <span className="shrink-0 font-mono text-sm font-semibold text-text-primary tabular-nums">
                  {formatScore(innings.runs, innings.wickets)}{" "}
                  <span className="text-xs font-normal text-text-muted">
                    ({formatOvers(innings.overs, innings.balls)})
                  </span>
                </span>
              ) : (
                <span className="font-mono text-xs text-text-muted">—</span>
              )}
            </div>
          ))}
        </div>

        <div className="mt-4 flex items-center justify-between gap-2 border-t border-border pt-3 text-xs">
          <span className="truncate text-text-secondary">
            {match.statusNote ?? formatMatchDateTime(match.startTime)}
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 font-medium text-accent transition-transform duration-150 group-hover:translate-x-0.5">
            Open
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </div>

        <div className="mt-2 flex items-center gap-1.5 text-[11px] text-text-muted">
          <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{match.venue}</span>
        </div>
      </Card>
    </Link>
  );
}
