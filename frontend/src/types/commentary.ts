export type BallOutcome =
  | "dot"
  | "run"
  | "four"
  | "six"
  | "wicket"
  | "wide"
  | "noball"
  | "bye"
  | "legbye";

export interface CommentaryEntry {
  id: string;
  matchId: string;
  inningsNumber: number;
  over: number;
  ball: number;
  ballLabel: string;
  runsScored: number;
  outcome: BallOutcome;
  isWicket: boolean;
  batterName: string;
  bowlerName: string;
  text: string;
  timestamp: string;
}
