export type PredictionBucket = "0-5" | "6-10" | "11+";

export interface Prediction {
  id: string;
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  points: number | null;
  status: "open" | "locked" | "scored";
  lockedAt: string | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface SubmitPredictionPayload {
  innings: number;
  over: number;
  bucket: PredictionBucket;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  totalPoints: number;
  predictionsCount: number;
  exactHits: number;
  adjacentHits: number;
  accuracyPercent: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: "fan" | "admin";
  text: string;
  createdAt: string;
}

export interface AskMatchMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  sources?: string[];
  answerable?: boolean;
  isError?: boolean;
}

export interface AskMatchResponse {
  answer: string;
  answerable?: boolean;
  sources?: string[];
  grounded?: boolean;
  aiAvailable?: boolean;
  model?: string;
  generatedAt: string;
}
