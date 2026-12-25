import {
  defaultAskMatchService,
  type AskMatchService,
} from "../ai/ask-match.service";
import {
  defaultCommentaryService,
  type CommentaryService,
} from "../ai/commentary.service";
import {
  defaultInningsSummaryService,
  type InningsSummaryService,
} from "../ai/innings-summary.service";
import {
  prismaAiRepository,
  type AiRepository,
  type CommentaryItemDto,
  type InningsSummaryDto,
} from "../repositories/ai.repository";
import {
  AppError,
  createConflictError,
  createNotFoundError,
  createTooManyRequestsError,
} from "../utils/errors";
import { formatSafeError } from "../utils/redact";
import type { WsBallEvent } from "../websocket/protocol";
import { defaultMatchEventBus, type MatchEventBus } from "../websocket/pubsub";

export interface AiIntelligenceServiceDeps {
  aiRepository: AiRepository;
  commentaryService: CommentaryService;
  askMatchService: AskMatchService;
  inningsSummaryService: InningsSummaryService;
  eventBus: MatchEventBus;
  retryDelayMs?: number;
  maxAttempts?: number;
}

export interface AskMatchApiResponse {
  answer: string;
  answerable: boolean;
  sources: string[];
  grounded: true;
  aiAvailable: true;
  model: string;
  generatedAt: string;
}

export function createAiIntelligenceService(deps: AiIntelligenceServiceDeps) {
  const inFlightCommentary = new Set<string>();
  const inFlightSummaries = new Set<string>();
  const retryDelayMs = deps.retryDelayMs ?? 300;
  const maxAttempts = deps.maxAttempts ?? 2;

  async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function generateAndPersistCommentary(
    matchId: string,
    seq: number
  ): Promise<CommentaryItemDto | null> {
    if (!deps.commentaryService.isLiveAiConfigured()) {
      return null;
    }

    const jobKey = `${matchId}:${seq}`;
    if (inFlightCommentary.has(jobKey)) {
      return null;
    }
    inFlightCommentary.add(jobKey);

    try {
      const delivery = await deps.aiRepository.getDeliveryForCommentary(
        matchId,
        seq
      );
      if (!delivery) {
        return null;
      }

      const existing = await deps.aiRepository.getCommentaryByDeliveryId(
        delivery.deliveryId
      );
      if (existing) {
        return existing;
      }

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const result = await deps.commentaryService.generateBallCommentary({
          matchId: delivery.matchId,
          deliveryId: delivery.deliveryId,
          seq: delivery.seq,
          inningsNumber: delivery.inningsNumber,
          overNumber: delivery.overNumber,
          ballNumber: delivery.ballNumber,
          battingTeam: delivery.battingTeam,
          bowlingTeam: delivery.bowlingTeam,
          batter: delivery.batter,
          nonStriker: delivery.nonStriker,
          bowler: delivery.bowler,
          runs: delivery.runs,
          extraRuns: delivery.extraRuns,
          wickets: delivery.wickets,
          deliveryType: delivery.deliveryType,
          isLegal: delivery.isLegal,
          wicketPlayer: delivery.wicketPlayer,
          dismissalType: delivery.dismissalType,
          totalRuns: delivery.totalRuns,
          inningsWickets: delivery.inningsWickets,
          oversDisplay: delivery.oversDisplay,
          runRate: delivery.runRate,
          target: delivery.target,
        });

        if (result.ok) {
          // Persist strictly BEFORE broadcasting commentary over WebSocket.
          const saved = await deps.aiRepository.saveDeliveryCommentary({
            matchId: delivery.matchId,
            deliveryId: delivery.deliveryId,
            text: result.text,
          });
          if (saved.created) {
            await deps.eventBus.publish(delivery.matchId, {
              type: "commentary",
              matchId: delivery.matchId,
              commentary: saved.item as unknown as Record<string, unknown>,
            });
          }
          return saved.item;
        }

        if (result.code === "NOT_CONFIGURED") {
          return null;
        }

        if (attempt < maxAttempts) {
          await sleep(retryDelayMs * attempt);
        }
      }

      return null;
    } catch (error) {
      console.error(
        `[AI COMMENTARY:${matchId}#${seq}] Async job failed:`,
        formatSafeError(error)
      );
      return null;
    } finally {
      inFlightCommentary.delete(jobKey);
    }
  }

  async function generateAndPersistSummary(
    matchId: string,
    inningsNumber: number,
    options?: { throwOnFailure?: boolean }
  ): Promise<InningsSummaryDto | null> {
    if (!deps.inningsSummaryService.isLiveAiConfigured()) {
      if (options?.throwOnFailure) {
        throw new AppError(
          503,
          "AI innings summary is unavailable because GEMINI_API_KEY is not configured.",
          { code: "AI_UNAVAILABLE" }
        );
      }
      return null;
    }

    const jobKey = `${matchId}:inn:${inningsNumber}`;
    if (inFlightSummaries.has(jobKey)) {
      if (options?.throwOnFailure) {
        throw createConflictError(
          "Innings summary generation is already in progress."
        );
      }
      return null;
    }
    inFlightSummaries.add(jobKey);

    try {
      const groundingResult =
        await deps.aiRepository.getCompletedInningsGrounding(
          matchId,
          inningsNumber
        );

      if (groundingResult.status === "not_found") {
        if (options?.throwOnFailure) {
          throw createNotFoundError(
            `Innings ${inningsNumber} not found for match ${matchId}`
          );
        }
        return null;
      }

      if (groundingResult.status === "incomplete") {
        if (options?.throwOnFailure) {
          throw createConflictError(
            `Cannot generate a final summary for innings ${inningsNumber} before it is completed.`
          );
        }
        return null;
      }

      const { grounding } = groundingResult;
      const existing = await deps.aiRepository.getInningsSummaryByInningsId(
        grounding.inningsId
      );
      if (existing) {
        return existing;
      }

      let lastFailureReason = "AI summary generation failed.";
      let lastFailureCode = "AI_UNAVAILABLE";
      let isRateLimit = false;

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const result = await deps.inningsSummaryService.generateSummary(
          grounding
        );
        if (result.ok) {
          const saved = await deps.aiRepository.saveInningsSummary({
            matchId,
            inningsId: grounding.inningsId,
            overview: result.data.overview,
            highlights: result.data.highlights,
            keyEvents: result.data.keyEvents,
            wicketsSummary: result.data.wicketsSummary,
            topBatting: result.data.topBatting,
            model: result.data.model,
          });
          if (saved.created) {
            await deps.eventBus.publish(matchId, {
              type: "summary",
              matchId,
              summary: saved.item as unknown as Record<string, unknown>,
            });
          }
          return saved.item;
        }

        lastFailureReason = result.reason;
        isRateLimit = result.code === "RATE_LIMITED";
        lastFailureCode =
          result.code === "RATE_LIMITED" ? "RATE_LIMITED" : "AI_UNAVAILABLE";

        if (result.code === "NOT_CONFIGURED") {
          break;
        }
        if (attempt < maxAttempts) {
          await sleep(retryDelayMs * attempt);
        }
      }

      if (options?.throwOnFailure) {
        if (isRateLimit) {
          throw createTooManyRequestsError(lastFailureReason);
        }
        throw new AppError(503, lastFailureReason, { code: lastFailureCode });
      }
      return null;
    } catch (error) {
      if (options?.throwOnFailure) {
        throw error;
      }
      console.error(
        `[AI SUMMARY:${matchId}:inn${inningsNumber}] Async job failed:`,
        formatSafeError(error)
      );
      return null;
    } finally {
      inFlightSummaries.delete(jobKey);
    }
  }

  return {
    enqueueBallCommentary(matchId: string, ballEvent: WsBallEvent): void {
      // Strictly fire-and-forget — never blocks simulator or WebSocket ball broadcast.
      void generateAndPersistCommentary(matchId, ballEvent.seq);
    },

    runBallCommentaryNow(
      matchId: string,
      seq: number
    ): Promise<CommentaryItemDto | null> {
      return generateAndPersistCommentary(matchId, seq);
    },

    enqueueInningsSummary(matchId: string, inningsNumber: number): void {
      void generateAndPersistSummary(matchId, inningsNumber, {
        throwOnFailure: false,
      });
    },

    async getCommentaryHistory(matchId: string, limit: number) {
      const commentary = await deps.aiRepository.getMatchCommentary(
        matchId,
        limit
      );
      if (commentary === null) {
        throw createNotFoundError(`Match not found: ${matchId}`);
      }
      const aiAvailable = deps.commentaryService.isLiveAiConfigured();
      return {
        commentary,
        aiAvailable,
        status: aiAvailable ? "available" : "unavailable",
        ...(!aiAvailable
          ? {
              message:
                "Live AI commentary is unavailable because GEMINI_API_KEY is not configured.",
            }
          : {}),
      };
    },

    async askMatch(
      matchId: string,
      question: string
    ): Promise<AskMatchApiResponse> {
      const context = await deps.aiRepository.getMatchGroundingContext(matchId);
      if (!context) {
        throw createNotFoundError(`Match not found: ${matchId}`);
      }

      if (!deps.askMatchService.isLiveAiConfigured()) {
        throw new AppError(
          503,
          "Ask the Match is currently unavailable because GEMINI_API_KEY is not configured.",
          { code: "AI_UNAVAILABLE" }
        );
      }

      const result = await deps.askMatchService.ask({ question, context });
      if (!result.ok) {
        if (result.code === "RATE_LIMITED") {
          throw createTooManyRequestsError(result.reason);
        }
        throw new AppError(503, result.reason, { code: "AI_UNAVAILABLE" });
      }

      return {
        answer: result.answer,
        answerable: result.answerable,
        sources: result.sources,
        grounded: true,
        aiAvailable: true,
        model: result.model,
        generatedAt: new Date().toISOString(),
      };
    },

    async getInningsSummaries(matchId: string) {
      const result = await deps.aiRepository.getMatchInningsSummaries(matchId);
      if (result === null) {
        throw createNotFoundError(`Match not found: ${matchId}`);
      }
      const aiAvailable = deps.inningsSummaryService.isLiveAiConfigured();
      return {
        summaries: result.summaries,
        aiAvailable,
        migrationPending: result.migrationPending,
        ...(!aiAvailable
          ? {
              message:
                "AI innings summaries are unavailable because GEMINI_API_KEY is not configured.",
            }
          : result.migrationPending
            ? {
                message:
                  "Innings summaries table migration has not yet been applied to the database.",
              }
            : {}),
      };
    },

    async generateInningsSummary(
      matchId: string,
      inningsNumber: number
    ): Promise<InningsSummaryDto> {
      const summary = await generateAndPersistSummary(matchId, inningsNumber, {
        throwOnFailure: true,
      });
      if (!summary) {
        throw new AppError(
          503,
          "Innings summary could not be generated right now.",
          { code: "AI_UNAVAILABLE" }
        );
      }
      return summary;
    },
  };
}

export const aiIntelligenceService = createAiIntelligenceService({
  aiRepository: prismaAiRepository,
  commentaryService: defaultCommentaryService,
  askMatchService: defaultAskMatchService,
  inningsSummaryService: defaultInningsSummaryService,
  eventBus: defaultMatchEventBus,
});
