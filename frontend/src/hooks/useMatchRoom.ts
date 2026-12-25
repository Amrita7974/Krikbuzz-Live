"use client";

import { useEffect, useRef } from "react";
import { WS_EVENT_TYPES } from "@/constants";
import { getSocket } from "@/lib/socket";
import { matchService } from "@/services";
import { useMatchStore } from "@/store";
import { ballToCommentaryEntry } from "@/utils";
import { useSocket } from "./useSocket";

export function useMatchRoom(matchId: string | undefined, since = 0) {
  const { connectionStatus } = useSocket({
    matchId,
    since,
    autoConnect: Boolean(matchId),
  });

  const setActiveMatch = useMatchStore((state) => state.setActiveMatch);
  const prependCommentary = useMatchStore((state) => state.prependCommentary);
  const applyAiCommentary = useMatchStore((state) => state.applyAiCommentary);
  const upsertInningsSummary = useMatchStore(
    (state) => state.upsertInningsSummary
  );
  const setLeaderboard = useMatchStore((state) => state.setLeaderboard);
  const appendChatMessage = useMatchStore((state) => state.appendChatMessage);
  const prevStatusRef = useRef(connectionStatus);

  // Backstop catch-up fetch after an automatic reconnect completes.
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = connectionStatus;

    if (!matchId || prev !== "reconnecting" || connectionStatus !== "connected") {
      return;
    }

    let cancelled = false;
    const socket = getSocket();
    const lastSeq = socket.getLastSeq();

    matchService
      .getBallsSince(matchId, lastSeq)
      .then((balls) => {
        if (cancelled || balls.length === 0) return;
        for (const ball of balls) {
          socket.updateSince(ball.seq);
          prependCommentary(ballToCommentaryEntry(ball));
        }
        return matchService.getMatchById(matchId);
      })
      .then((detail) => {
        if (!cancelled && detail) {
          setActiveMatch(detail);
        }
      })
      .catch(() => {
        // WebSocket replay stream handles missed balls as primary path.
      });

    return () => {
      cancelled = true;
    };
  }, [connectionStatus, matchId, prependCommentary, setActiveMatch]);

  useEffect(() => {
    if (!matchId) return;

    const socket = getSocket();

    const offAck = socket.on(WS_EVENT_TYPES.CONNECTION_ACK, () => {
      // Acknowledgement verified; replay follows directly from server.
    });

    const offBall = socket.on(WS_EVENT_TYPES.BALL, (event) => {
      if (event.matchId !== matchId) return;
      if (event.score && event.score.id === matchId) {
        setActiveMatch(event.score);
      }
      prependCommentary(ballToCommentaryEntry(event));
    });

    const offLeaderboard = socket.on(WS_EVENT_TYPES.LEADERBOARD, (event) => {
      if (event.matchId === matchId) {
        setLeaderboard(event.entries);
      }
    });

    const offChat = socket.on(WS_EVENT_TYPES.CHAT, (event) => {
      if (event.matchId === matchId) {
        appendChatMessage(event.message);
      }
    });

    const offCommentary = socket.on(WS_EVENT_TYPES.COMMENTARY, (event) => {
      if (event.matchId === matchId) {
        applyAiCommentary(event.commentary);
      }
    });

    const offSummary = socket.on(WS_EVENT_TYPES.SUMMARY, (event) => {
      if (event.matchId === matchId) {
        upsertInningsSummary(event.summary);
      }
    });

    return () => {
      offAck();
      offBall();
      offLeaderboard();
      offChat();
      offCommentary();
      offSummary();
    };
  }, [
    matchId,
    setActiveMatch,
    prependCommentary,
    applyAiCommentary,
    upsertInningsSummary,
    setLeaderboard,
    appendChatMessage,
  ]);

  return { connectionStatus };
}
