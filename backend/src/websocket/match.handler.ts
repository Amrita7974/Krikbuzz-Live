import type { IncomingMessage } from "node:http";
import type { WebSocket } from "ws";
import {
  createConnectionAck,
  parseAndValidateMatchQuery,
  serializeWsEvent,
  WS_CLOSE_CODES,
  type MatchConnectionContext,
} from "./protocol";

export interface TrackedMatchSocket extends WebSocket {
  isAlive?: boolean;
  matchId?: string;
}

const matchClients = new Map<string, Set<TrackedMatchSocket>>();

export function registerMatchClient(
  matchId: string,
  socket: TrackedMatchSocket
): void {
  let clients = matchClients.get(matchId);
  if (!clients) {
    clients = new Set();
    matchClients.set(matchId, clients);
  }
  clients.add(socket);
}

export function unregisterMatchClient(
  matchId: string,
  socket: TrackedMatchSocket
): void {
  const clients = matchClients.get(matchId);
  if (!clients) return;
  clients.delete(socket);
  if (clients.size === 0) {
    matchClients.delete(matchId);
  }
}

export function getMatchClientCount(matchId: string): number {
  return matchClients.get(matchId)?.size ?? 0;
}

export function clearAllMatchClients(): void {
  matchClients.clear();
}

export function parseMatchQueryParams(
  req: IncomingMessage
): ReturnType<typeof parseAndValidateMatchQuery> {
  return parseAndValidateMatchQuery(req.url);
}

export function handleMatchConnection(
  socket: TrackedMatchSocket,
  context: MatchConnectionContext
): void {
  socket.isAlive = true;
  socket.matchId = context.matchId;

  registerMatchClient(context.matchId, socket);

  const cleanup = () => {
    unregisterMatchClient(context.matchId, socket);
  };

  socket.on("pong", () => {
    socket.isAlive = true;
  });

  socket.once("close", cleanup);
  socket.once("error", cleanup);

  socket.on("message", () => {
    // Inbound WebSocket message handling will be wired with match features.
  });

  const ack = createConnectionAck(context.matchId, context.since);
  socket.send(serializeWsEvent(ack));
}

export function rejectInvalidConnection(
  socket: TrackedMatchSocket,
  code: string,
  message: string
): void {
  try {
    socket.send(serializeWsEvent({ type: "error", code, message }));
  } catch {
    // Ignore send errors on closing socket
  }
  socket.close(WS_CLOSE_CODES.POLICY_VIOLATION, message);
}
