"use client";

import { useEffect } from "react";
import { WS_EVENT_TYPES } from "@/constants";
import { getSocket } from "@/lib/socket";
import { useMatchStore } from "@/store";
import { useSocket } from "./useSocket";

export function useMatchRoom(matchId: string | undefined, since = 0) {
  const { connectionStatus } = useSocket({
    matchId,
    since,
    autoConnect: Boolean(matchId),
  });

  const setActiveMatch = useMatchStore((state) => state.setActiveMatch);
  const prependCommentary = useMatchStore((state) => state.prependCommentary);
  const setLeaderboard = useMatchStore((state) => state.setLeaderboard);
  const appendChatMessage = useMatchStore((state) => state.appendChatMessage);

  useEffect(() => {
    if (!matchId) return;

    const socket = getSocket();

    const offAck = socket.on(WS_EVENT_TYPES.CONNECTION_ACK, () => {
      // Acknowledgement verified by MatchWebSocketClient; no room emit needed.
    });

    const offBall = socket.on(WS_EVENT_TYPES.BALL, (event) => {
      if (event.matchId !== matchId) return;
      if (event.score && event.score.id === matchId) {
        setActiveMatch(event.score);
      }
      if (event.commentary && event.commentary.matchId === matchId) {
        prependCommentary(event.commentary);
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

    return () => {
      offAck();
      offBall();
      offLeaderboard();
      offChat();
    };
  }, [matchId, setActiveMatch, prependCommentary, setLeaderboard, appendChatMessage]);

  return { connectionStatus };
}
