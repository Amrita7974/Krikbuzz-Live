import {
  prismaMatchRepository,
  type CommitDeliveryResult,
  type MatchRepository,
  type PersistedBallRecord,
} from "../repositories/match.repository";
import { generateSimulatedDeliveryOutcome } from "../simulator/match-rosters";
import type { ApiMatchStatus, MatchDetailDto, MatchSummaryDto } from "../types/match";
import { createNotFoundError } from "../utils/errors";
import type { WsBallEvent } from "../websocket/protocol";
import { defaultMatchEventBus, type MatchEventBus } from "../websocket/pubsub";

export interface MatchServiceDeps {
  matchRepository: MatchRepository;
  eventBus: MatchEventBus;
  rng?: () => number;
  onBallCommitted?: (matchId: string, ballEvent: WsBallEvent) => void;
  onInningsCompleted?: (matchId: string, inningsNumber: number) => void;
}

export function createMatchService(deps: MatchServiceDeps) {
  const rng = deps.rng ?? Math.random;

  return {
    async ensureDemoMatch(): Promise<void> {
      await deps.matchRepository.ensureDemoMatch();
    },

    async listMatches(status?: ApiMatchStatus): Promise<MatchSummaryDto[]> {
      return deps.matchRepository.listMatches(status);
    },

    async getMatchDetail(matchId: string): Promise<MatchDetailDto> {
      const match = await deps.matchRepository.getMatchDetail(matchId);
      if (!match) {
        throw createNotFoundError(`Match not found: ${matchId}`);
      }
      return match;
    },

    async getBallsSince(
      matchId: string,
      since: number
    ): Promise<PersistedBallRecord[]> {
      const balls = await deps.matchRepository.getBallsSince(matchId, since);
      if (balls === null) {
        throw createNotFoundError(`Match not found: ${matchId}`);
      }
      return balls;
    },

    async getBallEventsSince(
      matchId: string,
      since: number
    ): Promise<WsBallEvent[]> {
      return deps.matchRepository.getBallEventsSince(matchId, since);
    },

    /**
     * Persists a single simulated delivery atomically and publishes ONLY after DB commit.
     * If commitNextDelivery rejects, nothing is broadcast to WebSocket subscribers.
     */
    async simulateSingleBall(matchId: string): Promise<CommitDeliveryResult> {
      const result = await deps.matchRepository.commitNextDelivery(
        matchId,
        ({ striker, nonStriker, bowler }) =>
          generateSimulatedDeliveryOutcome(striker, nonStriker, bowler, rng)
      );

      // Publish strictly AFTER the database transaction commits.
      await deps.eventBus.publish(matchId, result.ballEvent);
      if (result.leaderboardUpdated) {
        await deps.eventBus.publish(matchId, {
          type: "leaderboard",
          matchId,
          entries: result.leaderboardUpdated,
        });
      }

      // Async, non-blocking AI intelligence hooks (never delay simulator ticks or WS balls).
      try {
        deps.onBallCommitted?.(matchId, result.ballEvent);
      } catch {
        // Non-blocking safeguard: AI hook scheduling errors must never affect simulation.
      }
      if (result.completedInningsNumber !== undefined) {
        try {
          deps.onInningsCompleted?.(matchId, result.completedInningsNumber);
        } catch {
          // Non-blocking safeguard.
        }
      }

      return result;
    },
  };
}

export const matchService = createMatchService({
  matchRepository: prismaMatchRepository,
  eventBus: defaultMatchEventBus,
});
