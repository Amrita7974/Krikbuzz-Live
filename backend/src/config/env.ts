import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const POSTGRES_PROTOCOLS = new Set(["postgresql:", "postgres:"]);
const HTTP_PROTOCOLS = new Set(["http:", "https:"]);
const JWT_EXPIRES_IN_PATTERN = /^\d+[smhdw]?$/;

function isValidPostgresUrl(value: string): boolean {
  if (value.includes("YOUR_")) return false;
  try {
    const parsed = new URL(value);
    return POSTGRES_PROTOCOLS.has(parsed.protocol) && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return HTTP_PROTOCOLS.has(parsed.protocol) && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export const envSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    DATABASE_URL: z
      .string()
      .min(1, "DATABASE_URL is required")
      .refine(isValidPostgresUrl, {
        message: "DATABASE_URL must be a valid PostgreSQL connection URL",
      }),
    DIRECT_DATABASE_URL: z
      .string()
      .optional()
      .refine((value) => !value || isValidPostgresUrl(value), {
        message: "DIRECT_DATABASE_URL must be a valid PostgreSQL connection URL",
      }),
    JWT_SECRET: z
      .string()
      .min(16, "JWT_SECRET must be at least 16 characters long")
      .refine((value) => !value.includes("YOUR_"), {
        message: "JWT_SECRET must not be a placeholder value",
      }),
    JWT_EXPIRES_IN: z
      .string()
      .regex(JWT_EXPIRES_IN_PATTERN, {
        message: "JWT_EXPIRES_IN must be a valid duration (e.g., 7d, 24h, 3600)",
      })
      .default("7d"),
    FRONTEND_URL: z
      .string()
      .min(1)
      .default("http://localhost:3000")
      .refine(isValidHttpUrl, {
        message: "FRONTEND_URL must be a valid http(s) URL",
      }),
    GEMINI_API_KEY: z.string().optional(),
    DB_POOL_MAX: z.coerce.number().int().min(1).max(50).optional(),
    DB_POOL_IDLE_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(300000)
      .default(30000),
    DB_POOL_CONNECTION_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(60000)
      .default(10000),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === "production" && data.JWT_SECRET.length < 32) {
      ctx.addIssue({
        code: "custom",
        path: ["JWT_SECRET"],
        message: "JWT_SECRET must be at least 32 characters long in production",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    // Only output variable names and validation messages — never raw secret values.
    const formatted = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${formatted}`);
  }
  return parsed.data;
}

export const env: Env = parseEnv(process.env);
