import type { Server as HttpServer, IncomingMessage } from "http";
import { WebSocketServer, type WebSocket } from "ws";
import { handleMatchConnection, parseMatchQueryParams } from "./match.handler";

export const WS_PATH = "/ws";

let wssInstance: WebSocketServer | null = null;

export function attachWebSocketServer(server: HttpServer): WebSocketServer {
  if (wssInstance) {
    return wssInstance;
  }

  const wss = new WebSocketServer({
    server,
    path: WS_PATH,
  });

  wss.on("connection", (socket: WebSocket, req: IncomingMessage) => {
    const context = parseMatchQueryParams(req);
    handleMatchConnection(socket, context);
  });

  wssInstance = wss;
  return wss;
}

export function closeWebSocketServer(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!wssInstance) {
      resolve();
      return;
    }

    const current = wssInstance;
    wssInstance = null;

    current.close((error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}
