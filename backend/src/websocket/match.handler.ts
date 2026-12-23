import type { IncomingMessage } from "http";
import type { WebSocket } from "ws";

export interface MatchConnectionContext {
  matchId: string;
  since: number;
}

export function parseMatchQueryParams(
  req: IncomingMessage
): MatchConnectionContext {
  const rawUrl = req.url ?? "/ws";
  const parsed = new URL(rawUrl, "http://localhost");
  const matchId = parsed.searchParams.get("matchId")?.trim() ?? "";
  const rawSince = Number.parseInt(parsed.searchParams.get("since") ?? "0", 10);
  const since = Number.isFinite(rawSince) && rawSince >= 0 ? rawSince : 0;

  return { matchId, since };
}

export function handleMatchConnection(
  socket: WebSocket,
  context: MatchConnectionContext
): void {
  if (!context.matchId) {
    socket.close(1008, "Missing matchId query parameter");
    return;
  }

  // Send connection acknowledgement; broadcasting and catch-up replay
  // will be wired when the ball simulator and match services are added.
  socket.send(
    JSON.stringify({
      type: "connection:ack",
      matchId: context.matchId,
      since: context.since,
    })
  );

  socket.on("message", () => {
    // Inbound WebSocket message handlers will be added in a subsequent phase.
  });
}
