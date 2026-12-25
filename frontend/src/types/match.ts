export type MatchStatus = "live" | "upcoming" | "completed" | "abandoned";

export type MatchFormat = "T20" | "ODI" | "TEST" | "T10";

export type BallDeliveryType =
  | "NORMAL"
  | "WIDE"
  | "NO_BALL"
  | "BYE"
  | "LEG_BYE"
  | "PENALTY";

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
  battingTeam?: string;
  bowlingTeam?: string;
  runs: number;
  wickets: number;
  overs: number;
  balls: number;
  legalBalls?: number;
  extras?: number;
  runRate: number;
  requiredRunRate?: number;
  target?: number;
  status?: "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED";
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
  latestSeq?: number;
  updatedAt: string;
}

export interface MatchDetail extends MatchSummary {
  tossNote?: string;
  batting: BatterStats[];
  bowling: BowlerStats[];
  currentOverBalls: string[];
  predictionOpenOver?: number;
}

export interface BallRecord {
  seq: number;
  matchId: string;
  inningsNumber: number;
  overNumber: number;
  ballNumber: number;
  batter: string;
  nonStriker: string | null;
  bowler: string;
  runs: number;
  extraRuns: number;
  wickets: number;
  wicketPlayer: string | null;
  dismissalType: string | null;
  deliveryType: BallDeliveryType;
  isLegal: boolean;
  timestamp: string;
}
