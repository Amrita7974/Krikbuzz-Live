"use client";

import { useEffect, useState } from "react";
import { getSocket, type MatchWebSocketClient } from "@/lib/socket";
import { useMatchStore } from "@/store";

export interface UseSocketOptions {
  matchId?: string;
  since?: number;
  autoConnect?: boolean;
}

export function useSocket(options: UseSocketOptions = {}) {
  const { matchId, since = 0, autoConnect = Boolean(matchId) } = options;
  const connectionStatus = useMatchStore((state) => state.connectionStatus);
  const setConnectionStatus = useMatchStore((state) => state.setConnectionStatus);
  const [client] = useState<MatchWebSocketClient | null>(() =>
    typeof window !== "undefined" ? getSocket() : null
  );

  useEffect(() => {
    const socket = getSocket();
    const unsubscribeStatus = socket.onStatusChange((status) => {
      setConnectionStatus(status);
    });

    if (autoConnect && matchId) {
      socket.connect({ matchId, since });
    }

    return () => {
      unsubscribeStatus();
      if (autoConnect && matchId) {
        socket.disconnect();
      }
    };
  }, [autoConnect, matchId, since, setConnectionStatus]);

  return {
    socket: autoConnect && matchId ? client : null,
    connectionStatus,
  };
}
