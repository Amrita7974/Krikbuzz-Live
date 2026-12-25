import type { AiCommentaryItem, InningsSummary } from "./commentary";
import type { ChatMessage, LeaderboardEntry } from "./engagement";
import type { BallDeliveryType, MatchDetail } from "./match";

export type ConnectionStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "disconnected"
  | "error";

export interface WsConnectionAckEvent {
  type: "connection:ack";
  matchId: string;
  since: number;
  connectedAt: string;
}

export interface WsInningsSummary {
  inningsNumber: number;
  battingTeam: string;
  bowlingTeam: string;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  extras: number;
  overs: number;
  balls: number;
  oversDisplay: string;
  runRate: number;
  target: number | null;
  requiredRunRate: number | null;
  status: string;
}

export interface WsBallEvent {
  type: "ball";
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
  deliveryType: BallDeliveryType;
  isLegal: boolean;
  wicketPlayer: string | null;
  dismissalType: string | null;
  timestamp: string;
  innings?: WsInningsSummary;
  score?: MatchDetail;
}

export interface WsLeaderboardEvent {
  type: "leaderboard";
  matchId: string;
  entries: LeaderboardEntry[];
}

export interface WsChatEvent {
  type: "chat";
  matchId: string;
  message: ChatMessage;
}

export interface WsCommentaryEvent {
  type: "commentary";
  matchId: string;
  commentary: AiCommentaryItem;
}

export interface WsSummaryEvent {
  type: "summary";
  matchId: string;
  summary: InningsSummary;
}

export interface WsErrorEvent {
  type: "error";
  code: string;
  message: string;
}

export type WsServerEvent =
  | WsConnectionAckEvent
  | WsBallEvent
  | WsLeaderboardEvent
  | WsChatEvent
  | WsCommentaryEvent
  | WsSummaryEvent
  | WsErrorEvent;

export type WsServerEventType = WsServerEvent["type"];
