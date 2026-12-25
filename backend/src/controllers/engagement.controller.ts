import type { Request, Response } from "express";
import { engagementService as defaultEngagementService } from "../services/engagement.service";
import { createUnauthorizedError } from "../utils/errors";
import type {
  PostChatMessageBody,
  SubmitPredictionBody,
} from "../validators/engagement.validator";

type EngagementServiceContract = Pick<
  typeof defaultEngagementService,
  | "submitPrediction"
  | "getMyPredictions"
  | "getLeaderboard"
  | "getChatMessages"
  | "postChatMessage"
>;

let activeEngagementService: EngagementServiceContract = defaultEngagementService;

export function configureDefaultEngagementRuntime(
  service: EngagementServiceContract
): void {
  activeEngagementService = service;
}

export function createEngagementController(
  service?: EngagementServiceContract
) {
  const getService = () => service ?? activeEngagementService;

  return {
    async submitPrediction(req: Request, res: Response): Promise<void> {
      if (!req.user) {
        throw createUnauthorizedError("Authentication required");
      }
      const params = res.locals.validatedParams as { id: string };
      const body = req.body as SubmitPredictionBody;

      const prediction = await getService().submitPrediction({
        matchId: params.id,
        userId: req.user.id,
        innings: body.innings,
        over: body.over,
        bucket: body.bucket,
      });

      res.status(201).json({ prediction });
    },

    async getMyPredictions(req: Request, res: Response): Promise<void> {
      if (!req.user) {
        throw createUnauthorizedError("Authentication required");
      }
      const params = res.locals.validatedParams as { id: string };
      const predictions = await getService().getMyPredictions(
        params.id,
        req.user.id
      );
      res.status(200).json({ predictions });
    },

    async getLeaderboard(_req: Request, res: Response): Promise<void> {
      const params = res.locals.validatedParams as { id: string };
      const leaderboard = await getService().getLeaderboard(params.id);
      res.status(200).json({ leaderboard });
    },

    async getChatMessages(_req: Request, res: Response): Promise<void> {
      const params = res.locals.validatedParams as { id: string };
      const query = res.locals.validatedQuery as { limit?: number } | undefined;
      const messages = await getService().getChatMessages(
        params.id,
        query?.limit ?? 50
      );
      res.status(200).json({ messages });
    },

    async postChatMessage(req: Request, res: Response): Promise<void> {
      if (!req.user) {
        throw createUnauthorizedError("Authentication required");
      }
      const params = res.locals.validatedParams as { id: string };
      const body = req.body as PostChatMessageBody;

      const message = await getService().postChatMessage({
        matchId: params.id,
        userId: req.user.id,
        text: body.text,
      });

      res.status(201).json({ message });
    },
  };
}

export const engagementController = createEngagementController();
