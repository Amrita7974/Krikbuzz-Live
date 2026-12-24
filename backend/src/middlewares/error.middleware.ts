import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { env } from "../config/env";
import {
  AppError,
  createBadRequestError,
  createConflictError,
  createNotFoundError,
  createServiceUnavailableError,
} from "../utils/errors";
import type { ApiErrorResponse } from "../utils/response";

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

function isMalformedJsonError(err: unknown): boolean {
  return (
    err instanceof SyntaxError &&
    "status" in err &&
    (err as { status?: unknown }).status === 400
  );
}

interface PrismaLikeError {
  name?: string;
  code?: string;
}

function mapPrismaError(err: unknown): AppError | null {
  if (typeof err !== "object" || err === null) return null;
  const prismaError = err as PrismaLikeError;

  if (prismaError.name === "PrismaClientInitializationError") {
    return createServiceUnavailableError("Database is temporarily unavailable");
  }

  if (prismaError.name !== "PrismaClientKnownRequestError") {
    return null;
  }

  switch (prismaError.code) {
    case "P2002":
      return createConflictError(
        "A record with the provided unique value already exists"
      );
    case "P2003":
      return createBadRequestError("Referenced record does not exist");
    case "P2025":
      return createNotFoundError("Requested record was not found");
    case "P1001":
    case "P1002":
    case "P1008":
    case "P1017":
    case "P2024":
      return createServiceUnavailableError("Database is temporarily unavailable");
    default:
      return null;
  }
}

function redactSensitiveText(text: string): string {
  return text.replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, "[REDACTED_DATABASE_URL]");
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

  if (isMalformedJsonError(err)) {
    res.status(400).json({
      success: false,
      message: "Malformed JSON request body",
      code: "INVALID_JSON",
    });
    return;
  }

  const mappedPrismaError = mapPrismaError(err);
  if (mappedPrismaError) {
    res.status(mappedPrismaError.statusCode).json({
      success: false,
      message: mappedPrismaError.message,
      code: mappedPrismaError.code,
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

  if (env.NODE_ENV !== "test") {
    const safeLog =
      err instanceof Error ? redactSensitiveText(err.message) : "Unknown error";
    console.error("[ERROR]", err instanceof Error ? err.name : "Error", safeLog);
  }

  // Never expose stack traces or raw database details to HTTP clients.
  res.status(500).json({
    success: false,
    message: "Internal server error",
    code: "INTERNAL_SERVER_ERROR",
  });
}
