import type { Request, Response } from "express";
import { aiIntelligenceService as defaultAiIntelligenceService } from "../services/ai-intelligence.service";
import type { AskMatchBody } from "../validators/ai.validator";

type AiIntelligenceServiceContract = Pick<
  typeof defaultAiIntelligenceService,
  | "getCommentaryHistory"
  | "askMatch"
  | "getInningsSummaries"
  | "generateInningsSummary"
>;

let activeAiService: AiIntelligenceServiceContract = defaultAiIntelligenceService;

export function configureDefaultAiRuntime(
  service: AiIntelligenceServiceContract
): void {
  activeAiService = service;
}

export function createAiController(service?: AiIntelligenceServiceContract) {
  const getService = () => service ?? activeAiService;

  return {
    async getCommentary(_req: Request, res: Response): Promise<void> {
      const params = res.locals.validatedParams as { id: string };
      const query = res.locals.validatedQuery as { limit?: number } | undefined;
      const payload = await getService().getCommentaryHistory(
        params.id,
        query?.limit ?? 50
      );
      res.status(200).json(payload);
    },

    async askMatch(req: Request, res: Response): Promise<void> {
      const params = res.locals.validatedParams as { id: string };
      const body = req.body as AskMatchBody;
      const result = await getService().askMatch(params.id, body.question);
      res.status(200).json(result);
    },

    async getSummaries(_req: Request, res: Response): Promise<void> {
      const params = res.locals.validatedParams as { id: string };
      const payload = await getService().getInningsSummaries(params.id);
      res.status(200).json(payload);
    },

    async generateSummary(_req: Request, res: Response): Promise<void> {
      const params = res.locals.validatedParams as {
        id: string;
        inningsNumber: number;
      };
      const summary = await getService().generateInningsSummary(
        params.id,
        params.inningsNumber
      );
      res.status(200).json({ summary });
    },
  };
}

export const aiController = createAiController();
