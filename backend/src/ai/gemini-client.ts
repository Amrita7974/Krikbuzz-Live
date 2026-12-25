import { z } from "zod";
import { env } from "../config/env";
import { formatSafeError } from "../utils/redact";

export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

export type GeminiFailureCode =
  | "NOT_CONFIGURED"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "PROVIDER_ERROR"
  | "INVALID_OUTPUT";

export type GeminiJsonResult<T> =
  | { ok: true; data: T; model: string }
  | { ok: false; code: GeminiFailureCode; reason: string };

export interface GeminiJsonRequest<T> {
  apiKey: string | undefined;
  model?: string;
  systemInstruction: string;
  prompt: string;
  schema: z.ZodType<T>;
  timeoutMs?: number;
  maxOutputTokens?: number;
  temperature?: number;
  fetchFn?: typeof fetch;
  scope?: string;
}

export function hasConfiguredGeminiKey(
  apiKey: string | undefined
): apiKey is string {
  return Boolean(
    apiKey && apiKey.trim().length > 0 && !apiKey.trim().includes("YOUR_")
  );
}

/**
 * Shared server-side Gemini JSON helper.
 * - Sends API key via `x-goog-api-key` header (never in URL query parameters).
 * - Uses `systemInstruction` separately from untrusted user/data `contents`.
 * - Enforces AbortController timeouts and strict Zod validation.
 * - Never logs API keys or raw prompts containing user data.
 */
export async function callGeminiJson<T>(
  req: GeminiJsonRequest<T>
): Promise<GeminiJsonResult<T>> {
  if (!hasConfiguredGeminiKey(req.apiKey)) {
    return {
      ok: false,
      code: "NOT_CONFIGURED",
      reason: "AI provider is not configured (GEMINI_API_KEY is missing or placeholder).",
    };
  }

  const model = req.model ?? env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;
  const timeoutMs = req.timeoutMs ?? 8_000;
  const fetchFn = req.fetchFn ?? fetch;
  const scope = req.scope ?? "gemini";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const response = await fetchFn(endpoint, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": req.apiKey.trim(),
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: req.systemInstruction }],
        },
        contents: [
          {
            role: "user",
            parts: [{ text: req.prompt }],
          },
        ],
        generationConfig: {
          responseMimeType: "application/json",
          temperature: req.temperature ?? 0,
          maxOutputTokens: req.maxOutputTokens ?? 512,
        },
      }),
    });

    if (response.status === 429) {
      return {
        ok: false,
        code: "RATE_LIMITED",
        reason: "AI provider rate limit reached. Please retry shortly.",
      };
    }

    if (!response.ok) {
      console.error(
        `[AI:${scope}] Provider returned HTTP ${response.status}`
      );
      return {
        ok: false,
        code: "PROVIDER_ERROR",
        reason: "AI provider returned an error response.",
      };
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText || typeof rawText !== "string") {
      return {
        ok: false,
        code: "INVALID_OUTPUT",
        reason: "AI provider returned an empty response.",
      };
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      return {
        ok: false,
        code: "INVALID_OUTPUT",
        reason: "AI provider returned malformed JSON.",
      };
    }

    const validated = req.schema.safeParse(parsedJson);
    if (!validated.success) {
      return {
        ok: false,
        code: "INVALID_OUTPUT",
        reason: "AI provider output did not match the expected schema.",
      };
    }

    return { ok: true, data: validated.data, model };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      console.error(`[AI:${scope}] Provider request timed out after ${timeoutMs}ms`);
      return {
        ok: false,
        code: "TIMEOUT",
        reason: "AI provider request timed out.",
      };
    }

    console.error(`[AI:${scope}] Provider error:`, formatSafeError(error));
    return {
      ok: false,
      code: "PROVIDER_ERROR",
      reason: "AI provider is temporarily unavailable.",
    };
  } finally {
    clearTimeout(timeout);
  }
}
