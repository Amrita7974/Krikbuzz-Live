import { io, type Socket } from "socket.io-client";
import { STORAGE_KEYS } from "@/constants";
import type { ClientToServerEvents, ServerToClientEvents } from "@/types";
import { env } from "./env";

export type KrikbuzzSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socketInstance: KrikbuzzSocket | null = null;

function parseSocketConfig(wsUrl: string): { origin: string; path: string } {
  try {
    const parsed = new URL(wsUrl);
    const protocol =
      parsed.protocol === "wss:"
        ? "https:"
        : parsed.protocol === "ws:"
          ? "http:"
          : parsed.protocol;
    const origin = `${protocol}//${parsed.host}`;
    const trimmedPath = parsed.pathname.replace(/\/+$/, "");
    const path = trimmedPath && trimmedPath !== "/" ? trimmedPath : "/socket.io";
    return { origin, path };
  } catch {
    return { origin: "http://localhost:5000", path: "/ws" };
  }
}

export function getSocket(): KrikbuzzSocket {
  if (socketInstance) return socketInstance;

  const { origin, path } = parseSocketConfig(env.wsUrl);
  const token =
    typeof window !== "undefined"
      ? window.localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN)
      : null;

  socketInstance = io(origin, {
    path,
    autoConnect: false,
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: 5,
    reconnectionDelay: 1500,
    auth: token ? { token } : undefined,
  });

  return socketInstance;
}

export function connectSocket(token?: string | null): KrikbuzzSocket {
  const socket = getSocket();
  if (token !== undefined) {
    socket.auth = token ? { token } : {};
  }
  if (!socket.connected) {
    socket.connect();
  }
  return socket;
}

export function disconnectSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
  }
}
