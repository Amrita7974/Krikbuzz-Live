import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import type { JwtTokenPayload, UserRole } from "../types/auth";
import { createForbiddenError, createUnauthorizedError } from "../utils/errors";
import { isApiRole } from "../utils/roles";

const BEARER_HEADER_PATTERN = /^Bearer\s+(\S+)$/;

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (typeof header !== "string") {
    return null;
  }
  const match = BEARER_HEADER_PATTERN.exec(header.trim());
  return match ? match[1] : null;
}

export function createAuthenticateMiddleware(secret: string = env.JWT_SECRET) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req);
    if (!token) {
      next(createUnauthorizedError("Missing or malformed authorization token"));
      return;
    }

    try {
      const decoded = jwt.verify(token, secret, {
        algorithms: ["HS256"],
      }) as JwtTokenPayload;

      if (
        !decoded ||
        typeof decoded !== "object" ||
        typeof decoded.sub !== "string" ||
        decoded.sub.trim().length === 0 ||
        typeof decoded.email !== "string" ||
        decoded.email.trim().length === 0 ||
        !isApiRole(decoded.role)
      ) {
        next(createUnauthorizedError("Invalid token payload"));
        return;
      }

      req.user = {
        id: decoded.sub,
        email: decoded.email,
        role: decoded.role,
      };
      next();
    } catch {
      next(createUnauthorizedError("Invalid or expired token"));
    }
  };
}

export const authenticate = createAuthenticateMiddleware();

export function createOptionalAuthenticateMiddleware(
  secret: string = env.JWT_SECRET
) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req);
    if (!token) {
      next();
      return;
    }

    try {
      const decoded = jwt.verify(token, secret, {
        algorithms: ["HS256"],
      }) as JwtTokenPayload;

      if (
        decoded &&
        typeof decoded === "object" &&
        typeof decoded.sub === "string" &&
        decoded.sub.trim().length > 0 &&
        typeof decoded.email === "string" &&
        decoded.email.trim().length > 0 &&
        isApiRole(decoded.role)
      ) {
        req.user = {
          id: decoded.sub,
          email: decoded.email,
          role: decoded.role,
        };
      }
    } catch {
      // Ignore invalid optional token; route treats request as unauthenticated.
    }

    next();
  };
}

export const optionalAuthenticate = createOptionalAuthenticateMiddleware();

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(createUnauthorizedError());
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(createForbiddenError());
      return;
    }

    next();
  };
}

export const requireAdmin = requireRole("admin");
export const requireFan = requireRole("fan");
