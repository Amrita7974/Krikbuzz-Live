"use client";

import { useEffect } from "react";
import { SOCKET_EVENTS } from "@/constants";
import { getSocket } from "@/lib/socket";
import { useMatchStore } from "@/store";
import type { ChatMessage, CommentaryEntry, LeaderboardEntry, MatchDetail } from "@/types";
import { useSocket } from "./useSocket";

export function useMatchRoom(matchId: string | undefined) {
  const { connectionStatus } = useSocket(Boolean(matchId));
  const setActiveMatch = useMatchStore((state) => state.setActiveMatch);
  const prependCommentary = useMatchStore((state) => state.prependCommentary);
  const setLeaderboard = useMatchStore((state) => state.setLeaderboard);
  const appendChatMessage = useMatchStore((state) => state.appendChatMessage);

  useEffect(() => {
    if (!matchId) return;

    const socket = getSocket();

    const joinRoom = () => {
      socket.emit(SOCKET_EVENTS.JOIN_MATCH, { matchId });
    };

    const handleScoreUpdated = (payload: MatchDetail) => {
      if (payload.id === matchId) {
        setActiveMatch(payload);
      }
    };

    const handleCommentaryAdded = (payload: CommentaryEntry) => {
      if (payload.matchId === matchId) {
        prependCommentary(payload);
      }
    };

    const handleLeaderboardUpdated = (payload: {
      matchId: string;
      entries: LeaderboardEntry[];
    }) => {
      if (payload.matchId === matchId) {
        setLeaderboard(payload.entries);
      }
    };

    const handleChatMessage = (payload: ChatMessage) => {
      if (payload.matchId === matchId) {
        appendChatMessage(payload);
      }
    };

    if (socket.connected) {
      joinRoom();
    }

    socket.on(SOCKET_EVENTS.CONNECT, joinRoom);
    socket.on(SOCKET_EVENTS.SCORE_UPDATED, handleScoreUpdated);
    socket.on(SOCKET_EVENTS.COMMENTARY_ADDED, handleCommentaryAdded);
    socket.on(SOCKET_EVENTS.LEADERBOARD_UPDATED, handleLeaderboardUpdated);
    socket.on(SOCKET_EVENTS.CHAT_MESSAGE, handleChatMessage);

    return () => {
      socket.emit(SOCKET_EVENTS.LEAVE_MATCH, { matchId });
      socket.off(SOCKET_EVENTS.CONNECT, joinRoom);
      socket.off(SOCKET_EVENTS.SCORE_UPDATED, handleScoreUpdated);
      socket.off(SOCKET_EVENTS.COMMENTARY_ADDED, handleCommentaryAdded);
      socket.off(SOCKET_EVENTS.LEADERBOARD_UPDATED, handleLeaderboardUpdated);
      socket.off(SOCKET_EVENTS.CHAT_MESSAGE, handleChatMessage);
    };
  }, [matchId, setActiveMatch, prependCommentary, setLeaderboard, appendChatMessage]);

  return { connectionStatus };
}
