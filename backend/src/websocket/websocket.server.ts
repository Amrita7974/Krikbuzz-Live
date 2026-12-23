import type { Server as HttpServer, IncomingMessage } from "node:http";
import { WebSocketServer } from "ws";
import {
  clearAllMatchClients,
  handleMatchConnection,
  parseMatchQueryParams,
  rejectInvalidConnection,
  type TrackedMatchSocket,
} from "./match.handler";

export const WS_PATH = "/ws";
export const HEARTBEAT_INTERVAL_MS = 30_000;

let wssInstance: WebSocketServer | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;

function stopHeartbeat(): void {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function startHeartbeat(wss: WebSocketServer): void {
  stopHeartbeat();
  heartbeatTimer = setInterval(() => {
    for (const rawClient of wss.clients) {
      const client = rawClient as TrackedMatchSocket;
      if (client.isAlive === false) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      client.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);

  // Do not keep the Node.js event loop alive purely for the heartbeat interval.
  heartbeatTimer.unref?.();
}

export function attachWebSocketServer(server: HttpServer): WebSocketServer {
  if (wssInstance) {
    return wssInstance;
  }

  const wss = new WebSocketServer({
    server,
    path: WS_PATH,
  });

  wss.on("connection", (rawSocket, req: IncomingMessage) => {
    const socket = rawSocket as TrackedMatchSocket;
    const result = parseMatchQueryParams(req);

    if (!result.ok) {
      rejectInvalidConnection(socket, result.error.code, result.error.message);
      return;
    }

    handleMatchConnection(socket, result.value);
  });

  wss.on("close", () => {
    stopHeartbeat();
    clearAllMatchClients();
  });

  startHeartbeat(wss);
  wssInstance = wss;
  return wss;
}

export function closeWebSocketServer(): Promise<void> {
  return new Promise((resolve, reject) => {
    stopHeartbeat();

    if (!wssInstance) {
      clearAllMatchClients();
      resolve();
      return;
    }

    const current = wssInstance;
    wssInstance = null;

    for (const client of current.clients) {
      client.terminate();
    }

    clearAllMatchClients();

    current.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}
