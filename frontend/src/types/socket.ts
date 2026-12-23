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

export interface ServerToClientEvents {
  "match:score_updated": (payload: MatchDetail) => void;
  "match:commentary_added": (payload: CommentaryEntry) => void;
  "match:prediction_locked": (payload: { matchId: string; overNumber: number }) => void;
  "match:leaderboard_updated": (payload: {
    matchId: string;
    entries: LeaderboardEntry[];
  }) => void;
  "chat:message": (payload: ChatMessage) => void;
}

export interface ClientToServerEvents {
  "match:join": (payload: { matchId: string }) => void;
  "match:leave": (payload: { matchId: string }) => void;
  "chat:send": (payload: { matchId: string; content: string }) => void;
}
