import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Prefer DIRECT_DATABASE_URL (non-pooler Neon host) for Prisma Migrate advisory locks
    // and DDL. Falls back to DATABASE_URL when unset, or "" so `prisma generate` works offline.
    url: process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL || "",
  },
});
