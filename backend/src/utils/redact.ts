/**
 * Redacts connection strings, passwords, and bearer tokens before logging.
 */
export function redactSecrets(input: string): string {
  return input
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/rediss?:\/\/[^\s"'`]+/gi, "[REDACTED_REDIS_URL]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED_TOKEN]");
}

export function formatSafeError(error: unknown): string {
  if (error instanceof Error) {
    return redactSecrets(error.message);
  }
  return "Unknown error";
}
