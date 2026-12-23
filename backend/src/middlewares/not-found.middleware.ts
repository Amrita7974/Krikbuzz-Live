import type { NextFunction, Request, Response } from "express";
import { createNotFoundError } from "../utils/errors";

export function notFoundMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  next(createNotFoundError(`Route not found: ${req.method} ${req.originalUrl}`));
}
