export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code?: string;
  public readonly details?: Record<string, string[]>;
  public readonly isOperational: boolean;

  constructor(
    statusCode: number,
    message: string,
    options?: {
      code?: string;
      details?: Record<string, string[]>;
      isOperational?: boolean;
    }
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = options?.code;
    this.details = options?.details;
    this.isOperational = options?.isOperational ?? true;
    Error.captureStackTrace?.(this, this.constructor);
  }
}

export function createNotFoundError(message = "Resource not found"): AppError {
  return new AppError(404, message, { code: "NOT_FOUND" });
}

export function createUnauthorizedError(
  message = "Authentication required"
): AppError {
  return new AppError(401, message, { code: "UNAUTHORIZED" });
}

export function createForbiddenError(
  message = "You do not have permission to perform this action"
): AppError {
  return new AppError(403, message, { code: "FORBIDDEN" });
}

export function createBadRequestError(
  message = "Invalid request",
  details?: Record<string, string[]>
): AppError {
  return new AppError(400, message, { code: "BAD_REQUEST", details });
}
