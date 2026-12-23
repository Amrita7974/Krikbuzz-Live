import type { HTMLAttributes } from "react";
import { cn } from "@/utils";

export type BadgeVariant =
  | "neutral"
  | "live"
  | "accent"
  | "warning"
  | "info"
  | "danger";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  pulse?: boolean;
}

const variantClasses: Record<BadgeVariant, string> = {
  neutral: "bg-surface-elevated text-text-secondary border-border",
  live: "bg-live/15 text-red-400 border-live/35",
  accent: "bg-accent/12 text-green-400 border-accent/30",
  warning: "bg-warning/12 text-amber-300 border-warning/30",
  info: "bg-info/12 text-sky-300 border-info/30",
  danger: "bg-live/15 text-red-400 border-live/30",
};

export function Badge({
  className,
  variant = "neutral",
  pulse = false,
  children,
  ...props
}: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium leading-5",
        variantClasses[variant],
        className
      )}
      {...props}
    >
      {pulse && (
        <span
          className="h-1.5 w-1.5 rounded-full bg-current animate-pulse"
          aria-hidden="true"
        />
      )}
      {children}
    </span>
  );
}
