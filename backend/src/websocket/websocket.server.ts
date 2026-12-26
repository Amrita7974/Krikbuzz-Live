import type { Server as HttpServer, IncomingMessage } from "node:http";
import { WebSocketServer } from "ws";
import {
  clearAllMatchClients,
  handleMatchConnection,
  parseMatchQueryParams,
  rejectInvalidConnection,
  type MatchConnectionDependencies,
  type TrackedMatchSocket,
} from "./match.handler";
import { WS_CLOSE_CODES } from "./protocol";

export const WS_PATH = "/ws";
export const HEARTBEAT_INTERVAL_MS = 30_000;
export const MAX_WS_CONNECTIONS = 1000;
export const MAX_WS_PAYLOAD_BYTES = 16 * 1024; // 16 KiB inbound frame limit

export interface WebSocketServerOptions extends MatchConnectionDependencies {
  heartbeatIntervalMs?: number;
  maxConnections?: number;
  maxPayloadBytes?: number;
}

export interface ManagedWebSocketServer {
  wss: WebSocketServer;
  close(): Promise<void>;
}

/**
 * Creates an isolated native WebSocketServer attached to the given HTTP server.
 * Use this factory in tests or multi-instance setups; single-instance server.ts
 * uses attachWebSocketServer/closeWebSocketServer below.
 */
export function createWebSocketServer(
  server: HttpServer,
  options: WebSocketServerOptions = {}
): ManagedWebSocketServer {
  const maxConnections = options.maxConnections ?? MAX_WS_CONNECTIONS;
  const maxPayload = options.maxPayloadBytes ?? MAX_WS_PAYLOAD_BYTES;
  const heartbeatIntervalMs =
    options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;

  const wss = new WebSocketServer({
    server,
    path: WS_PATH,
    maxPayload,
  });

  const heartbeatTimer = setInterval(() => {
    for (const rawClient of wss.clients) {
      const client = rawClient as TrackedMatchSocket;
      if (client.isAlive === false) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      client.ping();
    }
  }, heartbeatIntervalMs);

  // Do not keep the Node.js event loop alive purely for the heartbeat interval.
  heartbeatTimer.unref?.();

  wss.on("connection", (rawSocket, req: IncomingMessage) => {
    const socket = rawSocket as TrackedMatchSocket;

    if (wss.clients.size > maxConnections) {
      socket.close(
        WS_CLOSE_CODES.INTERNAL_ERROR,
        "Server connection limit reached"
      );
      return;
    }

    const result = parseMatchQueryParams(req);
    if (!result.ok) {
      rejectInvalidConnection(socket, result.error.code, result.error.message);
      return;
    }

    handleMatchConnection(socket, result.value, {
      eventBus: options.eventBus,
      fetchMissedBalls: options.fetchMissedBalls,
      replayBatchSize: options.replayBatchSize,
      maxReplayBalls: options.maxReplayBalls,
    });
  });

  wss.on("close", () => {
    clearInterval(heartbeatTimer);
  });

  const close = (): Promise<void> =>
    new Promise((resolve, reject) => {
      clearInterval(heartbeatTimer);
      for (const client of wss.clients) {
        client.terminate();
      }
      wss.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });

  return { wss, close };
}

let managedInstance: ManagedWebSocketServer | null = null;

export function attachWebSocketServer(
  server: HttpServer,
  options: WebSocketServerOptions = {}
): WebSocketServer {
  if (managedInstance) {
    return managedInstance.wss;
  }

  managedInstance = createWebSocketServer(server, options);
  managedInstance.wss.once("close", () => {
    clearAllMatchClients();
  });
  return managedInstance.wss;
}

export async function closeWebSocketServer(): Promise<void> {
  if (!managedInstance) {
    clearAllMatchClients();
    return;
  }

  const current = managedInstance;
  managedInstance = null;
  clearAllMatchClients();
  await current.close();
}
