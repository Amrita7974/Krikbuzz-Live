import http from "node:http";
import { app } from "./app";
import { disconnectDatabase } from "./config/database";
import { env } from "./config/env";
import {
  attachWebSocketServer,
  closeWebSocketServer,
  WS_PATH,
} from "./websocket/websocket.server";

const server = http.createServer(app);
attachWebSocketServer(server);

server.listen(env.PORT, () => {
  console.log(
    `[Krikbuzz Live API] Listening on http://localhost:${env.PORT} (${env.NODE_ENV})`
  );
  console.log(
    `[Krikbuzz Live WS]  Ready on ws://localhost:${env.PORT}${WS_PATH}?matchId=<id>&since=0`
  );
});

let isShuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log(`[Krikbuzz Live] Received ${signal}. Shutting down gracefully...`);

  try {
    await closeWebSocketServer();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await disconnectDatabase();
    process.exit(0);
  } catch (error) {
    console.error("[Krikbuzz Live] Error during shutdown:", error);
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
