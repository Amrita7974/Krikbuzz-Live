"use client";

import { useEffect } from "react";
import { SOCKET_EVENTS } from "@/constants";
import { connectSocket, getSocket } from "@/lib/socket";
import { useAuthStore, useMatchStore } from "@/store";

export function useSocket(autoConnect = true) {
  const token = useAuthStore((state) => state.token);
  const connectionStatus = useMatchStore((state) => state.connectionStatus);
  const setConnectionStatus = useMatchStore((state) => state.setConnectionStatus);

  useEffect(() => {
    if (!autoConnect) return;

    const socket = getSocket();

    const handleConnect = () => setConnectionStatus("connected");
    const handleDisconnect = () => setConnectionStatus("disconnected");
    const handleConnectError = () => setConnectionStatus("error");
    const handleReconnectAttempt = () => setConnectionStatus("reconnecting");

    socket.on(SOCKET_EVENTS.CONNECT, handleConnect);
    socket.on(SOCKET_EVENTS.DISCONNECT, handleDisconnect);
    socket.on(SOCKET_EVENTS.CONNECT_ERROR, handleConnectError);
    socket.io.on("reconnect_attempt", handleReconnectAttempt);

    if (!socket.connected) {
      setConnectionStatus("connecting");
      connectSocket(token);
    } else {
      setConnectionStatus("connected");
    }

    return () => {
      socket.off(SOCKET_EVENTS.CONNECT, handleConnect);
      socket.off(SOCKET_EVENTS.DISCONNECT, handleDisconnect);
      socket.off(SOCKET_EVENTS.CONNECT_ERROR, handleConnectError);
      socket.io.off("reconnect_attempt", handleReconnectAttempt);
    };
  }, [autoConnect, token, setConnectionStatus]);

  return {
    socket: autoConnect ? getSocket() : null,
    connectionStatus,
  };
}
