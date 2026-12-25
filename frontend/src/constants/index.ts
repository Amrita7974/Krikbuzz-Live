export const APP_NAME = "Krikbuzz Live";
export const APP_TAGLINE =
  "Real-time cricket scores, ball-by-ball commentary, over predictions, fan chat, and AI match intelligence.";

export const ROUTES = {
  HOME: "/",
  LOGIN: "/login",
  SIGNUP: "/signup",
  MATCH: (id: string) => `/matches/${encodeURIComponent(id)}`,
} as const;

export const API_ENDPOINTS = {
  AUTH: {
    LOGIN: "/auth/login",
    SIGNUP: "/auth/signup",
    ME: "/auth/me",
  },
  MATCHES: {
    LIST: "/matches",
    DETAIL: (id: string) => `/matches/${encodeURIComponent(id)}`,
    BALLS: (id: string) => `/matches/${encodeURIComponent(id)}/balls`,
    COMMENTARY: (id: string) => `/matches/${encodeURIComponent(id)}/commentary`,
    SUMMARIES: (id: string) => `/matches/${encodeURIComponent(id)}/summaries`,
    PREDICTIONS: (id: string) => `/matches/${encodeURIComponent(id)}/predictions`,
    LEADERBOARD: (id: string) => `/matches/${encodeURIComponent(id)}/leaderboard`,
    CHAT: (id: string) => `/matches/${encodeURIComponent(id)}/chat`,
    ASK: (id: string) => `/matches/${encodeURIComponent(id)}/ask`,
  },
} as const;

export const WS_EVENT_TYPES = {
  CONNECTION_ACK: "connection:ack",
  BALL: "ball",
  COMMENTARY: "commentary",
  SUMMARY: "summary",
  LEADERBOARD: "leaderboard",
  CHAT: "chat",
  ERROR: "error",
} as const;

export const WS_CONFIG = {
  MAX_RECONNECT_ATTEMPTS: 8,
  BASE_RECONNECT_DELAY_MS: 1000,
  MAX_RECONNECT_DELAY_MS: 16000,
  POLICY_VIOLATION_CLOSE_CODE: 1008,
} as const;

export const USER_ROLES = {
  FAN: "fan",
  ADMIN: "admin",
} as const;

export const STORAGE_KEYS = {
  AUTH_TOKEN: "krikbuzz_auth_token",
} as const;

export const MATCH_TABS = [
  { id: "scoreboard", label: "Scoreboard" },
  { id: "commentary", label: "Commentary" },
  { id: "summary", label: "Summary" },
  { id: "predictions", label: "Predictions" },
  { id: "leaderboard", label: "Leaderboard" },
  { id: "chat", label: "Fan Chat" },
  { id: "ask-match", label: "Ask the Match" },
] as const;

export type MatchTabId = (typeof MATCH_TABS)[number]["id"];
