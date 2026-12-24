import type { CorsOptions } from "cors";
import { AppError } from "../utils/errors";
import { env } from "./env";

const allowedOrigins = new Set<string>([env.FRONTEND_URL.replace(/\/+$/, "")]);

export const corsOptions: CorsOptions = {
  origin(origin, callback) {
    // Allow non-browser requests (e.g., curl, server-to-server health checks)
    if (!origin) {
      callback(null, true);
      return;
    }

    const normalized = origin.replace(/\/+$/, "");
    if (allowedOrigins.has(normalized)) {
      callback(null, true);
      return;
    }

    callback(
      new AppError(403, "CORS policy rejected this origin", {
        code: "CORS_FORBIDDEN",
      })
    );
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
};
