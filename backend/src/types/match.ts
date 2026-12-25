export type ApiMatchStatus = "live" | "upcoming" | "completed" | "abandoned";
export type ApiMatchFormat = "T10" | "T20" | "ODI" | "TEST";

export interface TeamDto {
  id: string;
  name: string;
  shortName: string;
}

export interface OverRunPointDto {
  over: number;
  runs: number;
  cumulativeRuns: number;
  runRate: number;
  wickets: number;
}

export interface InningsScoreDto {
  inningsNumber: number;
  battingTeamId: string;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: number;
  balls: number;
  legalBalls: number;
  extras: number;
  runRate: number;
  requiredRunRate?: number;
  target?: number;
  status: "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED";
  oversTimeline?: OverRunPointDto[];
}

export interface BatterStatsDto {
  playerId: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOnStrike?: boolean;
  isOut?: boolean;
  dismissalText?: string;
}

export interface BowlerStatsDto {
  playerId: string;
  name: string;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
  isCurrent?: boolean;
}

export interface MatchSummaryDto {
  id: string;
  title: string;
  seriesName: string;
  format: ApiMatchFormat;
  status: ApiMatchStatus;
  venue: string;
  startTime: string;
  statusNote?: string;
  homeTeam: TeamDto;
  awayTeam: TeamDto;
  innings: InningsScoreDto[];
  latestSeq: number;
  updatedAt: string;
}

export interface MatchDetailDto extends MatchSummaryDto {
  tossNote?: string;
  batting: BatterStatsDto[];
  bowling: BowlerStatsDto[];
  currentOverBalls: string[];
  predictionOpenOver?: number;
}
