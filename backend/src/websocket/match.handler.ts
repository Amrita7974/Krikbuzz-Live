import type { IncomingMessage } from "node:http";
import WebSocket from "ws";
import {
  createConnectionAck,
  parseAndValidateMatchQuery,
  serializeWsEvent,
  WS_CLOSE_CODES,
  type MatchConnectionContext,
  type WsBallEvent,
  type WsServerEvent,
} from "./protocol";
import { defaultMatchEventBus, type MatchEventBus } from "./pubsub";

export const MAX_WS_BUFFERED_BYTES = 1_048_576; // 1 MiB backpressure ceiling
export const MAX_REPLAY_LIVE_BUFFER = 500;
export const DEFAULT_REPLAY_BATCH_SIZE = 500;
export const MAX_REPLAY_TOTAL_BALLS = 5_000;

export interface TrackedMatchSocket extends WebSocket {
  isAlive?: boolean;
  matchId?: string;
}

export type MissedBallsFetcher = (
  matchId: string,
  since: number
) => Promise<WsBallEvent[]>;

export interface MatchConnectionDependencies {
  eventBus?: MatchEventBus;
  fetchMissedBalls?: MissedBallsFetcher;
  replayBatchSize?: number;
  maxReplayBalls?: number;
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

function safeSend(socket: TrackedMatchSocket, payload: string): boolean {
  if (socket.readyState !== WebSocket.OPEN) {
    return false;
  }

  // Terminate slow consumers that exceed our backpressure buffer threshold.
  if (socket.bufferedAmount > MAX_WS_BUFFERED_BYTES) {
    socket.terminate();
    return false;
  }

  socket.send(payload);
  return true;
}

/**
 * Race-free reconnect replay:
 * 1. Subscribe to live events FIRST and buffer arriving balls while replaying.
 * 2. Fetch persisted deliveries with seq > since ordered by seq ASC.
 * 3. Send missed deliveries, then flush buffered live balls without duplicates.
 * 4. Transition to direct live streaming using an O(1) sequence watermark.
 */
export function handleMatchConnection(
  socket: TrackedMatchSocket,
  context: MatchConnectionContext,
  deps: MatchConnectionDependencies = {}
): void {
  const eventBus = deps.eventBus ?? defaultMatchEventBus;
  const fetchMissedBalls = deps.fetchMissedBalls;
  const replayBatchSize = Math.max(
    1,
    deps.replayBatchSize ?? DEFAULT_REPLAY_BATCH_SIZE
  );
  const maxReplayBalls = Math.max(
    replayBatchSize,
    deps.maxReplayBalls ?? MAX_REPLAY_TOTAL_BALLS
  );

  socket.isAlive = true;
  socket.matchId = context.matchId;

  registerMatchClient(context.matchId, socket);

  let closed = false;
  let isReplaying = Boolean(fetchMissedBalls);
  let highWatermark = context.since;
  const liveBallBuffer: WsBallEvent[] = [];
  const replayOtherBuffer: WsServerEvent[] = [];
  const replaySeenSeqs = new Set<number>();

  const unsubscribe = eventBus.subscribe(context.matchId, (event) => {
    if (closed) return;

    if (event.type === "ball") {
      if (isReplaying) {
        if (liveBallBuffer.length >= MAX_REPLAY_LIVE_BUFFER) {
          safeSend(
            socket,
            serializeWsEvent({
              type: "error",
              code: "REPLAY_OVERFLOW",
              message: "Client fell behind during replay; please reconnect",
            })
          );
          socket.close(WS_CLOSE_CODES.INTERNAL_ERROR, "Replay buffer overflow");
          return;
        }
        liveBallBuffer.push(event);
        return;
      }

      if (event.seq <= highWatermark) {
        return;
      }
      highWatermark = event.seq;
      safeSend(socket, serializeWsEvent(event));
      return;
    }

    if (isReplaying) {
      if (replayOtherBuffer.length < 100) {
        replayOtherBuffer.push(event);
      }
      return;
    }

    safeSend(socket, serializeWsEvent(event));
  });

  const cleanup = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    liveBallBuffer.length = 0;
    replayOtherBuffer.length = 0;
    replaySeenSeqs.clear();
    unregisterMatchClient(context.matchId, socket);
  };

  socket.on("pong", () => {
    socket.isAlive = true;
  });

  socket.once("close", cleanup);
  socket.once("error", cleanup);

  // Inbound client payloads are ignored for now; unauthenticated clients cannot trigger actions.
  socket.on("message", () => {
    // Reserved for future authenticated room commands.
  });

  safeSend(
    socket,
    serializeWsEvent(createConnectionAck(context.matchId, context.since))
  );

  if (!fetchMissedBalls) {
    return;
  }

  void (async () => {
    try {
      // Paginate through bounded replay batches so large gaps never clip silently
      // and never issue unbounded DB queries.
      let cursor = context.since;
      let totalReplayed = 0;

      while (!closed && socket.readyState === WebSocket.OPEN) {
        const missed = await fetchMissedBalls(context.matchId, cursor);
        if (closed || socket.readyState !== WebSocket.OPEN) return;
        if (missed.length === 0) {
          break;
        }

        const sortedMissed = [...missed].sort((a, b) => a.seq - b.seq);
        let advanced = false;

        for (const ball of sortedMissed) {
          if (ball.seq <= cursor || replaySeenSeqs.has(ball.seq)) {
            continue;
          }
          replaySeenSeqs.add(ball.seq);
          cursor = ball.seq;
          advanced = true;
          if (ball.seq > highWatermark) {
            highWatermark = ball.seq;
          }
          if (!safeSend(socket, serializeWsEvent(ball))) {
            return;
          }
          totalReplayed += 1;
          if (totalReplayed >= maxReplayBalls) {
            break;
          }
        }

        if (!advanced || missed.length < replayBatchSize) {
          break;
        }

        if (totalReplayed >= maxReplayBalls) {
          safeSend(
            socket,
            serializeWsEvent({
              type: "error",
              code: "REPLAY_LIMIT_EXCEEDED",
              message:
                "Too many missed deliveries for a single replay session; reconnect to continue catching up",
            })
          );
          socket.close(WS_CLOSE_CODES.INTERNAL_ERROR, "Replay limit exceeded");
          return;
        }
      }

      // Flush live balls that arrived while the DB replay query was in flight.
      const sortedBuffered = [...liveBallBuffer].sort((a, b) => a.seq - b.seq);
      liveBallBuffer.length = 0;
      for (const ball of sortedBuffered) {
        if (ball.seq <= context.since || replaySeenSeqs.has(ball.seq)) {
          continue;
        }
        replaySeenSeqs.add(ball.seq);
        if (ball.seq > highWatermark) {
          highWatermark = ball.seq;
        }
        if (!safeSend(socket, serializeWsEvent(ball))) {
          return;
        }
      }

      replaySeenSeqs.clear();
      isReplaying = false;

      for (const bufferedEvent of replayOtherBuffer.splice(0)) {
        if (!safeSend(socket, serializeWsEvent(bufferedEvent))) {
          return;
        }
      }
    } catch {
      if (closed) return;
      safeSend(
        socket,
        serializeWsEvent({
          type: "error",
          code: "REPLAY_FAILED",
          message: "Unable to replay missed deliveries",
        })
      );
      socket.close(WS_CLOSE_CODES.INTERNAL_ERROR, "Replay failed");
    }
  })();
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
