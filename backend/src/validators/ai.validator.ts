import { z } from "zod";
import { MATCH_ID_PATTERN } from "../websocket/protocol";

export const MAX_ASK_QUESTION_LENGTH = 400;

function sanitizeQuestionText(value: string): string {
  let cleaned = "";
  for (const char of value) {
    const code = char.charCodeAt(0);
    const isDisallowedControl =
      (code >= 0 && code <= 8) ||
      code === 11 ||
      code === 12 ||
      (code >= 14 && code <= 31) ||
      code === 127;
    if (!isDisallowedControl) {
      cleaned += char;
    }
  }
  return cleaned.replace(/\s+/g, " ").trim();
}

export const askMatchBodySchema = z.object({
  question: z
    .string()
    .transform(sanitizeQuestionText)
    .pipe(
      z
        .string()
        .min(3, "Question must be at least 3 characters")
        .max(
          MAX_ASK_QUESTION_LENGTH,
          `Question must be ${MAX_ASK_QUESTION_LENGTH} characters or fewer`
        )
    ),
});

export const commentaryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const inningsNumberParamsSchema = z.object({
  id: z.string().trim().regex(MATCH_ID_PATTERN, "Invalid match ID"),
  inningsNumber: z.coerce
    .number()
    .int("inningsNumber must be a whole number")
    .min(1, "inningsNumber must be at least 1")
    .max(100, "inningsNumber is out of valid range"),
});

export type AskMatchBody = z.infer<typeof askMatchBodySchema>;
export type CommentaryQuery = z.infer<typeof commentaryQuerySchema>;
export type InningsNumberParams = z.infer<typeof inningsNumberParamsSchema>;
