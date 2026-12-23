export type UserRole = "fan" | "admin";

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
}

export interface JwtTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  iat?: number;
  exp?: number;
}
