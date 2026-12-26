/**
 * Redacts connection strings, passwords, API keys, JWTs, and bearer tokens before logging.
 */
export function redactSecrets(input: string): string {
  return input
    .replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, "[REDACTED_DATABASE_URL]")
    .replace(/rediss?:\/\/[^\s"'`]+/gi, "[REDACTED_REDIS_URL]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED_TOKEN]")
    .replace(
      /([?&](?:api[_-]?key|key|access[_-]?token|token|password|secret)=)[^&#\s"'`]+/gi,
      "$1[REDACTED]"
    )
    .replace(
      /(x-goog-api-key["']?\s*[:=]\s*["']?)[^\s"',}]+/gi,
      "$1[REDACTED]"
    )
    .replace(
      /\b(GEMINI_API_KEY|JWT_SECRET|DATABASE_URL|DIRECT_DATABASE_URL|REDIS_URL)(\s*[:=]\s*["']?)[^\s"',}]+/gi,
      "$1$2[REDACTED]"
    )
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[REDACTED_API_KEY]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED_JWT]");
}

export function formatSafeError(error: unknown): string {
  if (error instanceof Error) {
    const message = redactSecrets(error.message);
    return message.length > 0 ? message : error.name;
  }
  return "Unknown error";
}
