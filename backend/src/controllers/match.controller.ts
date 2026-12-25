import type { Request, Response } from "express";
import {
  matchService as defaultMatchService,
} from "../services/match.service";
import {
  DEFAULT_SIMULATOR_INTERVAL_MS,
  SimulatorManager,
} from "../simulator/ball.simulator";
import type { ApiMatchStatus } from "../types/match";
import type { SimulateMatchBody } from "../validators/match.validator";

type MatchServiceContract = Pick<
  typeof defaultMatchService,
  "listMatches" | "getMatchDetail" | "getBallsSince" | "simulateSingleBall"
>;

let activeMatchService: MatchServiceContract = defaultMatchService;

export const defaultSimulatorManager = new SimulatorManager((matchId) =>
  activeMatchService.simulateSingleBall(matchId)
);

export function configureDefaultMatchRuntime(service: MatchServiceContract): void {
  activeMatchService = service;
  defaultSimulatorManager.setTickFn((matchId) =>
    activeMatchService.simulateSingleBall(matchId)
  );
}

export function createMatchController(
  service: MatchServiceContract = defaultMatchService,
  simulatorManager: SimulatorManager = defaultSimulatorManager
) {
  return {
    async listMatches(_req: Request, res: Response): Promise<void> {
      const query = res.locals.validatedQuery as { status?: ApiMatchStatus } | undefined;
      const matches = await service.listMatches(query?.status);
      res.status(200).json({ matches });
    },

    async getMatchById(_req: Request, res: Response): Promise<void> {
      const params = res.locals.validatedParams as { id: string };
      const match = await service.getMatchDetail(params.id);
      res.status(200).json({ match });
    },

    async getBallsSince(_req: Request, res: Response): Promise<void> {
      const params = res.locals.validatedParams as { id: string };
      const query = res.locals.validatedQuery as { since?: number } | undefined;
      const since = query?.since ?? 0;
      const balls = await service.getBallsSince(params.id, since);
      // Matches the exact challenge contract: { "balls": [...] }
      res.status(200).json({ balls });
    },

    async simulate(req: Request, res: Response): Promise<void> {
      const params = res.locals.validatedParams as { id: string };
      const body = (req.body as SimulateMatchBody) ?? { action: "tick" };

      if (body.action === "start") {
        // Verify the match exists before spinning up a simulator loop.
        await service.getMatchDetail(params.id);
        const intervalMs = body.intervalMs ?? DEFAULT_SIMULATOR_INTERVAL_MS;
        const result = simulatorManager.start(params.id, intervalMs);
        res.status(200).json({
          matchId: params.id,
          status: result.alreadyRunning ? "already_running" : "started",
          intervalMs,
        });
        return;
      }

      if (body.action === "stop") {
        const result = await simulatorManager.stop(params.id);
        res.status(200).json({
          matchId: params.id,
          status: result.stopped ? "stopped" : "not_running",
        });
        return;
      }

      const committed = await simulatorManager.tickOnce(params.id);
      res.status(200).json({
        matchId: params.id,
        status: "simulated",
        ball: committed.ballEvent,
      });
    },
  };
}

export const matchController = createMatchController();
