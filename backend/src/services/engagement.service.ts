import {
  defaultModerationService,
  type ModerationService,
} from "../ai/moderation.service";
import {
  prismaEngagementRepository,
  type ChatMessageDto,
  type EngagementRepository,
  type LeaderboardEntryDto,
  type PredictionDto,
} from "../repositories/engagement.repository";
import {
  createNotFoundError,
  createServiceUnavailableError,
  createUnprocessableError,
} from "../utils/errors";
import type { ApiPredictionBucket } from "./prediction-scoring.service";
import { defaultMatchEventBus, type MatchEventBus } from "../websocket/pubsub";

export interface EngagementServiceDeps {
  engagementRepository: EngagementRepository;
  moderationService: ModerationService;
  eventBus: MatchEventBus;
}

export function createEngagementService(deps: EngagementServiceDeps) {
  return {
    async submitPrediction(input: {
      matchId: string;
      userId: string;
      innings: number;
      over: number;
      bucket: ApiPredictionBucket;
    }): Promise<PredictionDto> {
      return deps.engagementRepository.submitPrediction(input);
    },

    async getMyPredictions(
      matchId: string,
      userId: string
    ): Promise<PredictionDto[]> {
      const items = await deps.engagementRepository.getUserPredictions(
        matchId,
        userId
      );
      if (items === null) {
        throw createNotFoundError(`Match not found: ${matchId}`);
      }
      return items;
    },

    async getLeaderboard(matchId: string): Promise<LeaderboardEntryDto[]> {
      const entries = await deps.engagementRepository.getLeaderboard(matchId);
      if (entries === null) {
        throw createNotFoundError(`Match not found: ${matchId}`);
      }
      return entries;
    },

    async getChatMessages(
      matchId: string,
      limit: number
    ): Promise<ChatMessageDto[]> {
      const messages = await deps.engagementRepository.getApprovedChatMessages(
        matchId,
        limit
      );
      if (messages === null) {
        throw createNotFoundError(`Match not found: ${matchId}`);
      }
      return messages;
    },

    /**
     * Validates match existence, moderates content BEFORE persisting, saves only approved
     * messages, and broadcasts strictly AFTER DB commit.
     */
    async postChatMessage(input: {
      matchId: string;
      userId: string;
      text: string;
    }): Promise<ChatMessageDto> {
      const exists = await deps.engagementRepository.matchExists(input.matchId);
      if (!exists) {
        throw createNotFoundError(`Match not found: ${input.matchId}`);
      }

      const moderation = await deps.moderationService.reviewMessage(input.text);
      if (moderation.providerUnavailable) {
        throw createServiceUnavailableError(
          moderation.reason ?? "Chat moderation is temporarily unavailable."
        );
      }

      if (!moderation.allowed) {
        throw createUnprocessableError(
          moderation.reason ?? "Message violated chat moderation guidelines.",
          "MODERATION_REJECTED"
        );
      }

      // Persist strictly before broadcasting.
      const saved = await deps.engagementRepository.saveApprovedChatMessage({
        matchId: input.matchId,
        userId: input.userId,
        text: input.text,
      });

      await deps.eventBus.publish(input.matchId, {
        type: "chat",
        matchId: input.matchId,
        message: saved as unknown as Record<string, unknown>,
      });

      return saved;
    },
  };
}

export const engagementService = createEngagementService({
  engagementRepository: prismaEngagementRepository,
  moderationService: defaultModerationService,
  eventBus: defaultMatchEventBus,
});
