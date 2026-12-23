import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Loaded from .env at CLI runtime. Empty fallback allows `prisma generate`
    // to run during foundation setup before a Neon DATABASE_URL is configured.
    url: process.env.DATABASE_URL ?? "",
  },
});
