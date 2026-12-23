import { format, formatDistanceToNow, isValid, parseISO } from "date-fns";

export function formatMatchDateTime(isoString: string): string {
  const date = parseISO(isoString);
  if (!isValid(date)) return "TBD";
  return format(date, "dd MMM yyyy, HH:mm");
}

export function formatRelativeTime(isoString: string): string {
  const date = parseISO(isoString);
  if (!isValid(date)) return "";
  return formatDistanceToNow(date, { addSuffix: true });
}

export function formatClockTime(isoString: string): string {
  const date = parseISO(isoString);
  if (!isValid(date)) return "";
  return format(date, "HH:mm");
}

export function formatScore(runs: number, wickets: number): string {
  return `${runs}/${wickets}`;
}

export function formatOvers(overs: number, balls: number): string {
  return `${overs}.${balls}`;
}

export function formatRunRate(value: number): string {
  if (!Number.isFinite(value)) return "0.00";
  return value.toFixed(2);
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
