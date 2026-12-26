"use client";

import { useEffect, useRef } from "react";
import { WS_EVENT_TYPES } from "@/constants";
import { getSocket } from "@/lib/socket";
import { matchService } from "@/services";
import { useMatchStore } from "@/store";
import type { MatchDetail, WsBallEvent } from "@/types";
import { ballToCommentaryEntry } from "@/utils";
import { useSocket } from "./useSocket";

export const BALL_BATCH_FLUSH_MS = 50;

export function useMatchRoom(
  matchId: string | undefined,
  since: number | null = 0
) {
  const { connectionStatus } = useSocket({
    matchId,
    since: since ?? 0,
    autoConnect: Boolean(matchId) && since !== null,
  });

  const setActiveMatch = useMatchStore((state) => state.setActiveMatch);
  const mergeCommentary = useMatchStore((state) => state.mergeCommentary);
  const applyBallBatch = useMatchStore((state) => state.applyBallBatch);
  const applyAiCommentary = useMatchStore((state) => state.applyAiCommentary);
  const upsertInningsSummary = useMatchStore(
    (state) => state.upsertInningsSummary
  );
  const setLeaderboard = useMatchStore((state) => state.setLeaderboard);
  const appendChatMessage = useMatchStore((state) => state.appendChatMessage);
  const prevStatusRef = useRef(connectionStatus);

  // Backstop catch-up fetch after an automatic reconnect completes (single batched merge).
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
        let maxSeq = lastSeq;
        for (const ball of balls) {
          if (ball.seq > maxSeq) maxSeq = ball.seq;
        }
        socket.updateSince(maxSeq);
        mergeCommentary(balls.map(ballToCommentaryEntry));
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
  }, [connectionStatus, matchId, mergeCommentary, setActiveMatch]);

  useEffect(() => {
    if (!matchId) return;

    const socket = getSocket();
    let pendingBalls: WsBallEvent[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    const flushBalls = () => {
      flushTimer = null;
      if (pendingBalls.length === 0) return;

      const batch = pendingBalls;
      pendingBalls = [];

      let latestScore: MatchDetail | null = null;
      let highestScoreSeq = -1;
      for (const ev of batch) {
        if (ev.score && ev.score.id === matchId) {
          const scoreSeq = ev.score.latestSeq ?? ev.seq;
          if (scoreSeq >= highestScoreSeq) {
            highestScoreSeq = scoreSeq;
            latestScore = ev.score;
          }
        }
      }

      applyBallBatch(batch.map(ballToCommentaryEntry), latestScore);
    };

    const offAck = socket.on(WS_EVENT_TYPES.CONNECTION_ACK, () => {
      // Acknowledgement verified; replay follows directly from server.
    });

    const offBall = socket.on(WS_EVENT_TYPES.BALL, (event) => {
      if (event.matchId !== matchId) return;
      pendingBalls.push(event);
      if (!flushTimer) {
        flushTimer = setTimeout(flushBalls, BALL_BATCH_FLUSH_MS);
      }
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
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      pendingBalls = [];
      offAck();
      offBall();
      offLeaderboard();
      offChat();
      offCommentary();
      offSummary();
    };
  }, [
    matchId,
    applyBallBatch,
    applyAiCommentary,
    upsertInningsSummary,
    setLeaderboard,
    appendChatMessage,
  ]);

  return { connectionStatus };
}
