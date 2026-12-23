import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import type { JwtTokenPayload, UserRole } from "../types/auth";
import { createForbiddenError, createUnauthorizedError } from "../utils/errors";

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return null;
  }
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

function isValidRole(value: unknown): value is UserRole {
  return value === "fan" || value === "admin";
}

export function authenticate(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const token = extractBearerToken(req);
  if (!token) {
    next(createUnauthorizedError("Missing or malformed authorization token"));
    return;
  }

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as JwtTokenPayload;

    if (
      !decoded ||
      typeof decoded.sub !== "string" ||
      typeof decoded.email !== "string" ||
      !isValidRole(decoded.role)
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
}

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
