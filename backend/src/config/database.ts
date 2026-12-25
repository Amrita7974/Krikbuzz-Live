import { PrismaPg } from "@prisma/adapter-pg";
import { Pool, type PoolConfig } from "pg";
import { PrismaClient } from "../generated/prisma/client";
import { env, type Env } from "./env";

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
  pgPool?: Pool;
};

/**
 * Safe metadata extracted from a pg error without exposing connection strings or credentials.
 */
function formatSafeDatabaseError(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const code = "code" in error && typeof error.code === "string" ? error.code : undefined;
    const name = "name" in error && typeof error.name === "string" ? error.name : undefined;
    if (code && name) return `${name} (${code})`;
    if (code) return `DatabaseError (${code})`;
    if (name) return name;
  }
  return "Unknown database error";
}

export function buildPoolConfig(config: Env = env): PoolConfig {
  return {
    connectionString: config.DATABASE_URL,
    // Tune via DB_POOL_MAX; keep defaults conservative for Neon pooled connections.
    max: config.DB_POOL_MAX ?? (config.NODE_ENV === "production" ? 10 : 5),
    idleTimeoutMillis: config.DB_POOL_IDLE_TIMEOUT_MS,
    connectionTimeoutMillis: config.DB_POOL_CONNECTION_TIMEOUT_MS,
    allowExitOnIdle: config.NODE_ENV !== "production",
  };
}

function createPgPool(): Pool {
  const pool = new Pool(buildPoolConfig(env));

  // Prevent unhandled EventEmitter crashes when Neon closes idle connections.
  pool.on("error", (error) => {
    if (env.NODE_ENV !== "test") {
      console.error("[DB POOL ERROR]", formatSafeDatabaseError(error));
    }
  });

  return pool;
}

function createPrismaClient(pool: Pool): PrismaClient {
  const adapter = new PrismaPg(pool);
  return new PrismaClient({
    adapter,
    log: env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
}

export const pgPool: Pool = globalForPrisma.pgPool ?? createPgPool();

export const prisma: PrismaClient =
  globalForPrisma.prisma ?? createPrismaClient(pgPool);

if (env.NODE_ENV !== "production") {
  globalForPrisma.pgPool = pgPool;
  globalForPrisma.prisma = prisma;
}

export async function checkDatabaseConnection(): Promise<void> {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch (error) {
    throw new Error(
      `Database connectivity check failed: ${formatSafeDatabaseError(error)}`,
      { cause: error }
    );
  }
}

let isDisconnecting = false;

export async function disconnectDatabase(): Promise<void> {
  if (isDisconnecting) return;
  isDisconnecting = true;

  try {
    await prisma.$disconnect();
    if (!pgPool.ended) {
      await pgPool.end();
    }
  } finally {
    delete globalForPrisma.prisma;
    delete globalForPrisma.pgPool;
    isDisconnecting = false;
  }
}
