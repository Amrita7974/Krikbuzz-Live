export type MatchStatus = "live" | "upcoming" | "completed" | "abandoned";

export type MatchFormat = "T20" | "ODI" | "TEST" | "T10";

export interface Team {
  id: string;
  name: string;
  shortName: string;
  logoUrl?: string;
  colorHex?: string;
}

export interface OverRunPoint {
  over: number;
  runs: number;
  cumulativeRuns: number;
  runRate: number;
  wickets: number;
}

export interface InningsScore {
  inningsNumber: number;
  battingTeamId: string;
  runs: number;
  wickets: number;
  overs: number;
  balls: number;
  runRate: number;
  requiredRunRate?: number;
  target?: number;
  oversTimeline?: OverRunPoint[];
}

export interface BatterStats {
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

export interface BowlerStats {
  playerId: string;
  name: string;
  overs: string;
  maidens: number;
  runs: number;
  wickets: number;
  economy: number;
  isCurrent?: boolean;
}

export interface MatchSummary {
  id: string;
  title: string;
  seriesName: string;
  format: MatchFormat;
  status: MatchStatus;
  venue: string;
  startTime: string;
  statusNote?: string;
  homeTeam: Team;
  awayTeam: Team;
  innings: InningsScore[];
  updatedAt: string;
}

export interface MatchDetail extends MatchSummary {
  tossNote?: string;
  batting: BatterStats[];
  bowling: BowlerStats[];
  currentOverBalls: string[];
  predictionOpenOver?: number;
}
