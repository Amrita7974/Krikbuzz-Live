import { z } from "zod";
import { MATCH_ID_PATTERN } from "../websocket/protocol";

export const matchIdParamsSchema = z.object({
  id: z
    .string()
    .trim()
    .regex(MATCH_ID_PATTERN, "Invalid match ID"),
});

export const matchListQuerySchema = z.object({
  status: z.enum(["live", "upcoming", "completed", "abandoned"]).optional(),
});

export const ballsSinceQuerySchema = z.object({
  since: z.coerce
    .number()
    .int("since must be an integer")
    .min(0, "since must be non-negative")
    .refine(Number.isSafeInteger, "since is out of safe integer range")
    .default(0),
});

export const simulateMatchBodySchema = z
  .object({
    action: z.enum(["start", "stop", "tick"]).default("tick"),
    intervalMs: z.coerce.number().int().min(1000).max(60000).optional(),
  })
  .default({ action: "tick" });

export type MatchIdParams = z.infer<typeof matchIdParamsSchema>;
export type MatchListQuery = z.infer<typeof matchListQuerySchema>;
export type BallsSinceQuery = z.infer<typeof ballsSinceQuerySchema>;
export type SimulateMatchBody = z.infer<typeof simulateMatchBodySchema>;
