import type { CommentaryEntry } from "./commentary";
import type { ChatMessage, LeaderboardEntry } from "./engagement";
import type { MatchDetail } from "./match";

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

export interface WsBallEvent {
  type: "ball";
  seq: number;
  matchId: string;
  timestamp: string;
  commentary?: CommentaryEntry;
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
  | WsErrorEvent;

export type WsServerEventType = WsServerEvent["type"];
