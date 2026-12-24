import type { UserRole as DbUserRole } from "../generated/prisma/enums";
import type { UserRole } from "../types/auth";

export function toApiRole(role: DbUserRole): UserRole {
  return role === "ADMIN" ? "admin" : "fan";
}

export function isApiRole(value: unknown): value is UserRole {
  return value === "fan" || value === "admin";
}
