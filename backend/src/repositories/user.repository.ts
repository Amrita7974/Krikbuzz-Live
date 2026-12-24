import { prisma } from "../config/database";
import { UserRole as DbUserRole } from "../generated/prisma/enums";

export interface PublicUserRecord {
  id: string;
  name: string;
  email: string;
  role: DbUserRole;
  createdAt: Date;
}

export interface AuthUserRecord extends PublicUserRecord {
  passwordHash: string;
}

export interface CreateFanUserInput {
  name: string;
  email: string;
  passwordHash: string;
}

export interface UserRepository {
  findByEmailForAuth(email: string): Promise<AuthUserRecord | null>;
  findByIdPublic(id: string): Promise<PublicUserRecord | null>;
  createFanUser(input: CreateFanUserInput): Promise<PublicUserRecord>;
}

const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  createdAt: true,
} as const;

const authUserSelect = {
  ...publicUserSelect,
  passwordHash: true,
} as const;

export const prismaUserRepository: UserRepository = {
  async findByEmailForAuth(email: string): Promise<AuthUserRecord | null> {
    return prisma.user.findUnique({
      where: { email },
      select: authUserSelect,
    });
  },

  async findByIdPublic(id: string): Promise<PublicUserRecord | null> {
    return prisma.user.findUnique({
      where: { id },
      select: publicUserSelect,
    });
  },

  async createFanUser(input: CreateFanUserInput): Promise<PublicUserRecord> {
    // Public signup always persists role = FAN; callers cannot supply a role.
    return prisma.user.create({
      data: {
        name: input.name,
        email: input.email,
        passwordHash: input.passwordHash,
        role: DbUserRole.FAN,
      },
      select: publicUserSelect,
    });
  },
};
