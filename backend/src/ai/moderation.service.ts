import { z } from "zod";
import { env } from "../config/env";
import { formatSafeError } from "../utils/redact";

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
  provider: "gemini" | "deterministic-fallback";
  providerUnavailable?: boolean;
}

export interface ModerationService {
  reviewMessage(content: string): Promise<ModerationResult>;
  isLiveAiConfigured(): boolean;
}

const geminiModerationPayloadSchema = z.object({
  allowed: z.boolean(),
  reason: z.string().max(255).optional(),
});

// Deterministic severe-abuse fallback rules used ONLY when no real AI provider key is configured.
// Note: This is NOT live AI moderation; configure GEMINI_API_KEY for LLM-based contextual review.
const BLOCKED_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\b(kill\s+yourself|kys|i\s+will\s+kill\s+you|murder\s+you)\b/i,
    reason: "Message contains violent threat or self-harm language.",
  },
  {
    pattern: /\b(fuck\s*you|fucking\s+idiot|motherfucker|bitch|asshole|bastard|cunt|slut|whore)\b/i,
    reason: "Message contains abusive or harassing language.",
  },
  {
    pattern: /\b(nigger|nigga|faggot|retard|chink|paki|kike)\b/i,
    reason: "Message contains hate speech or slurs.",
  },
  {
    pattern: /(https?:\/\/\S+|www\.\S+){2,}/i,
    reason: "Message flagged as repetitive link spam.",
  },
];

function normalizeForModeration(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/0/g, "o")
    .replace(/1/g, "i")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/5/g, "s")
    .replace(/\$/g, "s")
    .replace(/@/g, "a")
    .replace(/\s+/g, " ")
    .trim();
}

export class DeterministicModerationService implements ModerationService {
  isLiveAiConfigured(): boolean {
    return false;
  }

  async reviewMessage(content: string): Promise<ModerationResult> {
    const normalized = normalizeForModeration(content);
    for (const rule of BLOCKED_PATTERNS) {
      if (rule.pattern.test(content) || rule.pattern.test(normalized)) {
        return {
          allowed: false,
          reason: rule.reason,
          provider: "deterministic-fallback",
        };
      }
    }
    return { allowed: true, provider: "deterministic-fallback" };
  }
}

export interface GeminiModerationOptions {
  apiKey: string;
  model?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

/**
 * Server-side Gemini moderation provider.
 * Fail-closed: network errors, timeouts, or malformed responses NEVER bypass moderation.
 */
export class GeminiModerationService implements ModerationService {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(options: GeminiModerationOptions) {
    this.apiKey = options.apiKey;
    this.model = options.model ?? "gemini-2.5-flash";
    this.timeoutMs = options.timeoutMs ?? 5_000;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  isLiveAiConfigured(): boolean {
    return true;
  }

  async reviewMessage(content: string): Promise<ModerationResult> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
      const response = await this.fetchFn(endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: [
                    "You are a strict cricket fan-chat content moderator.",
                    "Decide whether the user message is safe to display in a public sports chat.",
                    "Reject harassment, hate speech, slurs, threats, self-harm, explicit sexual content, or spam.",
                    "Allow normal sports banter, criticism of tactics, and excitement.",
                    'Respond strictly with JSON: {"allowed": true} or {"allowed": false, "reason": "short reason"}.',
                    `Message: ${JSON.stringify(content)}`,
                  ].join("\n"),
                },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0,
            maxOutputTokens: 120,
          },
        }),
      });

      if (!response.ok) {
        return {
          allowed: false,
          reason: "Moderation service is temporarily unavailable.",
          provider: "gemini",
          providerUnavailable: true,
        };
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        return {
          allowed: false,
          reason: "Moderation service returned an empty response.",
          provider: "gemini",
          providerUnavailable: true,
        };
      }

      const parsed = geminiModerationPayloadSchema.safeParse(JSON.parse(rawText));
      if (!parsed.success) {
        return {
          allowed: false,
          reason: "Moderation service returned an invalid response.",
          provider: "gemini",
          providerUnavailable: true,
        };
      }

      return {
        allowed: parsed.data.allowed,
        reason: parsed.data.reason ?? (parsed.data.allowed ? undefined : "Message violated chat guidelines."),
        provider: "gemini",
      };
    } catch (error) {
      console.error("[MODERATION:gemini] Provider error:", formatSafeError(error));
      return {
        allowed: false,
        reason: "Moderation service is temporarily unavailable.",
        provider: "gemini",
        providerUnavailable: true,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}

export function hasRealGeminiKey(apiKey: string | undefined): apiKey is string {
  return Boolean(apiKey && apiKey.trim().length > 0 && !apiKey.includes("YOUR_"));
}

export function createModerationService(
  apiKey: string | undefined = env.GEMINI_API_KEY
): ModerationService {
  if (hasRealGeminiKey(apiKey)) {
    return new GeminiModerationService({ apiKey: apiKey.trim() });
  }
  return new DeterministicModerationService();
}

export const defaultModerationService: ModerationService = createModerationService();
