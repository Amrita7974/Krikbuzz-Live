"use client";

import { Wifi, WifiOff } from "lucide-react";
import type { ConnectionStatus } from "@/types";
import { Badge, type BadgeVariant } from "./Badge";

interface ConnectionBadgeProps {
  status: ConnectionStatus;
}

const statusConfig: Record<
  ConnectionStatus,
  { label: string; variant: BadgeVariant; pulse?: boolean; offline?: boolean }
> = {
  idle: { label: "Standby", variant: "neutral", offline: true },
  connecting: { label: "Connecting", variant: "warning", pulse: true },
  connected: { label: "Live Sync", variant: "accent", pulse: true },
  reconnecting: { label: "Reconnecting", variant: "warning", pulse: true },
  disconnected: { label: "Offline", variant: "neutral", offline: true },
  error: { label: "Socket Offline", variant: "danger", offline: true },
};

export function ConnectionBadge({ status }: ConnectionBadgeProps) {
  const config = statusConfig[status];
  const Icon = config.offline ? WifiOff : Wifi;

  return (
    <Badge variant={config.variant} pulse={config.pulse} aria-live="polite">
      <Icon className="h-3 w-3" aria-hidden="true" />
      {config.label}
    </Badge>
  );
}
