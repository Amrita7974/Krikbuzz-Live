import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError, createBadRequestError } from "../utils/errors";
import type { ApiErrorResponse } from "../utils/response";
import { env } from "../config/env";

function formatZodIssues(error: ZodError): Record<string, string[]> {
  const details: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join(".") : "_root";
    if (!details[key]) {
      details[key] = [];
    }
    details[key].push(issue.message);
  }
  return details;
}

export function errorMiddleware(
  err: unknown,
  _req: Request,
  res: Response<ApiErrorResponse>,
  _next: NextFunction
): void {
  void _next;

  if (err instanceof ZodError) {
    const badRequest = createBadRequestError(
      "Validation failed",
      formatZodIssues(err)
    );
    res.status(badRequest.statusCode).json({
      success: false,
      message: badRequest.message,
      code: badRequest.code,
      details: badRequest.details,
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      message: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    });
    return;
  }

  if (err instanceof Error && err.message.startsWith("Origin not allowed by CORS")) {
    res.status(403).json({
      success: false,
      message: "CORS policy rejected this origin",
      code: "CORS_FORBIDDEN",
    });
    return;
  }

  const message =
    env.NODE_ENV === "production"
      ? "Internal server error"
      : err instanceof Error
        ? err.message
        : "Internal server error";

  if (env.NODE_ENV !== "test") {
    console.error("[ERROR]", err);
  }

  res.status(500).json({
    success: false,
    message,
    code: "INTERNAL_SERVER_ERROR",
  });
}
