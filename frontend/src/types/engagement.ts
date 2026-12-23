export interface Prediction {
  id: string;
  matchId: string;
  userId: string;
  inningsNumber: number;
  overNumber: number;
  predictedRuns: number;
  actualRuns?: number;
  pointsAwarded?: number;
  status: "pending" | "scored" | "locked";
  createdAt: string;
}

export interface SubmitPredictionPayload {
  inningsNumber: number;
  overNumber: number;
  predictedRuns: number;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  totalPoints: number;
  predictionsCount: number;
  exactHits: number;
  accuracyPercent: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: "fan" | "admin";
  content: string;
  createdAt: string;
}

export interface AskMatchMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  sources?: string[];
}

export interface AskMatchResponse {
  answer: string;
  sources?: string[];
  generatedAt: string;
}
