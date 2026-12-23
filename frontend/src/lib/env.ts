const DEFAULT_API_URL = "http://localhost:5000/api";
const DEFAULT_WS_URL = "ws://localhost:5000/ws";

export const env = {
  apiUrl: (process.env.NEXT_PUBLIC_API_URL || DEFAULT_API_URL).replace(/\/+$/, ""),
  wsUrl: (process.env.NEXT_PUBLIC_WS_URL || DEFAULT_WS_URL).replace(/\/+$/, ""),
} as const;
