import { z } from "zod";
import { PREDICTION_BUCKETS } from "../services/prediction-scoring.service";

export const MAX_CHAT_MESSAGE_LENGTH = 500;

export const submitPredictionSchema = z.object({
  innings: z.coerce
    .number()
    .int("innings must be a whole number")
    .min(1, "innings must be at least 1")
    .max(100, "innings is out of valid range"),
  over: z.coerce
    .number()
    .int("over must be a whole number")
    .min(1, "over must be at least 1")
    .max(100, "over is out of valid range"),
  bucket: z.enum(PREDICTION_BUCKETS, {
    error: "bucket must be one of: 0-5, 6-10, 11+",
  }),
});

function sanitizeChatText(value: string): string {
  // Strip ASCII control characters (except tab/newline/space) without control regexes.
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
  return cleaned.trim();
}

export const postChatMessageSchema = z.object({
  text: z
    .string()
    .transform(sanitizeChatText)
    .pipe(
      z
        .string()
        .min(1, "Message cannot be empty")
        .max(
          MAX_CHAT_MESSAGE_LENGTH,
          `Message must be ${MAX_CHAT_MESSAGE_LENGTH} characters or fewer`
        )
    ),
});

export const chatHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type SubmitPredictionBody = z.infer<typeof submitPredictionSchema>;
export type PostChatMessageBody = z.infer<typeof postChatMessageSchema>;
export type ChatHistoryQuery = z.infer<typeof chatHistoryQuerySchema>;
