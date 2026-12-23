import type { Request, Response } from "express";
import { Router } from "express";

export const healthRouter = Router();

healthRouter.get("/", (_req: Request, res: Response) => {
  res.status(200).json({ status: "ok" });
});
