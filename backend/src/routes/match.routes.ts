import { Router } from "express";
import { aiController } from "../controllers/ai.controller";
import { engagementController } from "../controllers/engagement.controller";
import { matchController } from "../controllers/match.controller";
import {
  askRateLimiter as defaultAskRateLimiter,
  authenticate as defaultAuthenticate,
  chatRateLimiter as defaultChatRateLimiter,
  optionalAuthenticate as defaultOptionalAuthenticate,
  requireAdmin as defaultRequireAdmin,
  requireFan as defaultRequireFan,
  validateRequest,
} from "../middlewares";
import {
  askMatchBodySchema,
  commentaryQuerySchema,
  inningsNumberParamsSchema,
} from "../validators/ai.validator";
import {
  chatHistoryQuerySchema,
  postChatMessageSchema,
  submitPredictionSchema,
} from "../validators/engagement.validator";
import {
  ballsSinceQuerySchema,
  matchIdParamsSchema,
  matchListQuerySchema,
  simulateMatchBodySchema,
} from "../validators/match.validator";

export function createMatchRouter(
  controller: Pick<
    typeof matchController,
    "listMatches" | "getMatchById" | "getBallsSince" | "simulate"
  > = matchController,
  options: {
    authenticate?: typeof defaultAuthenticate;
    optionalAuthenticate?: typeof defaultOptionalAuthenticate;
    requireAdmin?: typeof defaultRequireAdmin;
    requireFan?: typeof defaultRequireFan;
    chatRateLimiter?: typeof defaultChatRateLimiter;
    askRateLimiter?: typeof defaultAskRateLimiter;
    engagementController?: Pick<
      typeof engagementController,
      | "submitPrediction"
      | "getMyPredictions"
      | "getLeaderboard"
      | "getChatMessages"
      | "postChatMessage"
    >;
    aiController?: Pick<
      typeof aiController,
      "getCommentary" | "askMatch" | "getSummaries" | "generateSummary"
    >;
  } = {}
): Router {
  const router = Router();
  const authenticate = options.authenticate ?? defaultAuthenticate;
  const optionalAuthenticate =
    options.optionalAuthenticate ?? defaultOptionalAuthenticate;
  const requireAdmin = options.requireAdmin ?? defaultRequireAdmin;
  const requireFan = options.requireFan ?? defaultRequireFan;
  const chatRateLimiter = options.chatRateLimiter ?? defaultChatRateLimiter;
  const askRateLimiter = options.askRateLimiter ?? defaultAskRateLimiter;
  const engagement = options.engagementController ?? engagementController;
  const ai = options.aiController ?? aiController;

  router.get(
    "/",
    validateRequest({ query: matchListQuerySchema }),
    controller.listMatches
  );

  router.get(
    "/:id",
    validateRequest({ params: matchIdParamsSchema }),
    controller.getMatchById
  );

  router.get(
    "/:id/balls",
    validateRequest({
      params: matchIdParamsSchema,
      query: ballsSinceQuerySchema,
    }),
    controller.getBallsSince
  );

  router.post(
    "/:id/simulate",
    authenticate,
    requireAdmin,
    validateRequest({
      params: matchIdParamsSchema,
      body: simulateMatchBodySchema,
    }),
    controller.simulate
  );

  // Phase 4: Predictions (FAN only) & Leaderboard (public)
  router.post(
    "/:id/predictions",
    authenticate,
    requireFan,
    validateRequest({
      params: matchIdParamsSchema,
      body: submitPredictionSchema,
    }),
    engagement.submitPrediction
  );

  router.get(
    "/:id/predictions",
    authenticate,
    requireFan,
    validateRequest({ params: matchIdParamsSchema }),
    engagement.getMyPredictions
  );

  router.get(
    "/:id/leaderboard",
    validateRequest({ params: matchIdParamsSchema }),
    engagement.getLeaderboard
  );

  // Phase 4: Fan Chat history (public read) & message submit (FAN only, rate-limited, moderated)
  router.get(
    "/:id/chat",
    validateRequest({
      params: matchIdParamsSchema,
      query: chatHistoryQuerySchema,
    }),
    engagement.getChatMessages
  );

  router.post(
    "/:id/chat",
    authenticate,
    requireFan,
    chatRateLimiter,
    validateRequest({
      params: matchIdParamsSchema,
      body: postChatMessageSchema,
    }),
    engagement.postChatMessage
  );

  // Phase 5: AI commentary history, Ask the Match, and completed-innings summaries
  router.get(
    "/:id/commentary",
    validateRequest({
      params: matchIdParamsSchema,
      query: commentaryQuerySchema,
    }),
    ai.getCommentary
  );

  router.post(
    "/:id/ask",
    optionalAuthenticate,
    askRateLimiter,
    validateRequest({
      params: matchIdParamsSchema,
      body: askMatchBodySchema,
    }),
    ai.askMatch
  );

  router.get(
    "/:id/summaries",
    validateRequest({ params: matchIdParamsSchema }),
    ai.getSummaries
  );

  router.post(
    "/:id/innings/:inningsNumber/summary",
    authenticate,
    requireAdmin,
    validateRequest({ params: inningsNumberParamsSchema }),
    ai.generateSummary
  );

  return router;
}

export const matchRouter = createMatchRouter();
