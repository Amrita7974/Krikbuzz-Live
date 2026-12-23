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
    LOGOUT: "/auth/logout",
  },
  MATCHES: {
    LIST: "/matches",
    DETAIL: (id: string) => `/matches/${encodeURIComponent(id)}`,
    COMMENTARY: (id: string) => `/matches/${encodeURIComponent(id)}/commentary`,
    PREDICTIONS: (id: string) => `/matches/${encodeURIComponent(id)}/predictions`,
    LEADERBOARD: (id: string) => `/matches/${encodeURIComponent(id)}/leaderboard`,
    CHAT: (id: string) => `/matches/${encodeURIComponent(id)}/chat`,
    ASK: (id: string) => `/matches/${encodeURIComponent(id)}/ask`,
  },
} as const;

export const SOCKET_EVENTS = {
  CONNECT: "connect",
  DISCONNECT: "disconnect",
  CONNECT_ERROR: "connect_error",
  JOIN_MATCH: "match:join",
  LEAVE_MATCH: "match:leave",
  SCORE_UPDATED: "match:score_updated",
  COMMENTARY_ADDED: "match:commentary_added",
  PREDICTION_LOCKED: "match:prediction_locked",
  LEADERBOARD_UPDATED: "match:leaderboard_updated",
  CHAT_MESSAGE: "chat:message",
  CHAT_SEND: "chat:send",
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
  { id: "predictions", label: "Predictions" },
  { id: "leaderboard", label: "Leaderboard" },
  { id: "chat", label: "Fan Chat" },
  { id: "ask-match", label: "Ask the Match" },
] as const;

export type MatchTabId = (typeof MATCH_TABS)[number]["id"];
