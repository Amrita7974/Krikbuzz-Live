import bcrypt from "bcrypt";
import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env";
import {
  prismaUserRepository,
  type PublicUserRecord,
  type UserRepository,
} from "../repositories/user.repository";
import type { JwtTokenPayload, UserRole } from "../types/auth";
import {
  createConflictError,
  createUnauthorizedError,
} from "../utils/errors";
import { toApiRole } from "../utils/roles";
import type { LoginInput, SignupInput } from "../validators/auth.validator";

export const BCRYPT_ROUNDS = 12;

export interface PublicUserDto {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export interface AuthResultDto {
  token: string;
  user: PublicUserDto;
}

export interface AuthServiceDeps {
  userRepository: UserRepository;
  jwtSecret: string;
  jwtExpiresIn: string;
  bcryptRounds?: number;
}

function toPublicUserDto(user: PublicUserRecord): PublicUserDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: toApiRole(user.role),
    createdAt: user.createdAt.toISOString(),
  };
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "PrismaClientKnownRequestError" &&
    "code" in error &&
    error.code === "P2002"
  );
}

function signAccessToken(
  user: PublicUserDto,
  secret: string,
  expiresIn: string
): string {
  const payload: Pick<JwtTokenPayload, "sub" | "email" | "role"> = {
    sub: user.id,
    email: user.email,
    role: user.role,
  };

  return jwt.sign(payload, secret, {
    algorithm: "HS256",
    expiresIn: expiresIn as SignOptions["expiresIn"],
  });
}

export function createAuthService(deps: AuthServiceDeps) {
  const rounds = deps.bcryptRounds ?? BCRYPT_ROUNDS;
  let dummyHashPromise: Promise<string> | null = null;

  const getDummyHash = (): Promise<string> => {
    if (!dummyHashPromise) {
      dummyHashPromise = bcrypt.hash("timing-equalization-placeholder", rounds);
    }
    return dummyHashPromise;
  };

  return {
    async signup(input: SignupInput): Promise<AuthResultDto> {
      const normalizedEmail = input.email.trim().toLowerCase();
      const existing = await deps.userRepository.findByEmailForAuth(
        normalizedEmail
      );
      if (existing) {
        throw createConflictError("An account with this email already exists");
      }

      const passwordHash = await bcrypt.hash(input.password, rounds);

      let created: PublicUserRecord;
      try {
        created = await deps.userRepository.createFanUser({
          name: input.name.trim(),
          email: normalizedEmail,
          passwordHash,
        });
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          throw createConflictError("An account with this email already exists");
        }
        throw error;
      }

      const user = toPublicUserDto(created);
      const token = signAccessToken(user, deps.jwtSecret, deps.jwtExpiresIn);
      return { token, user };
    },

    async login(input: LoginInput): Promise<AuthResultDto> {
      const normalizedEmail = input.email.trim().toLowerCase();
      const record = await deps.userRepository.findByEmailForAuth(
        normalizedEmail
      );

      // Equalize bcrypt work when the user does not exist to limit user enumeration.
      const hashToCompare = record ? record.passwordHash : await getDummyHash();
      const isPasswordValid = await bcrypt.compare(input.password, hashToCompare);

      if (!record || !isPasswordValid) {
        throw createUnauthorizedError("Invalid email or password");
      }

      const user = toPublicUserDto(record);
      const token = signAccessToken(user, deps.jwtSecret, deps.jwtExpiresIn);
      return { token, user };
    },

    async getCurrentUser(userId: string): Promise<PublicUserDto> {
      const record = await deps.userRepository.findByIdPublic(userId);
      if (!record) {
        throw createUnauthorizedError("Invalid or expired token");
      }
      return toPublicUserDto(record);
    },
  };
}

export const authService = createAuthService({
  userRepository: prismaUserRepository,
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  bcryptRounds: BCRYPT_ROUNDS,
});
