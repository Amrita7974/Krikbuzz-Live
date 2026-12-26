import { isIP } from "node:net";
import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { corsOptions } from "./config/cors";
import { errorMiddleware, notFoundMiddleware } from "./middlewares";
import { apiRouter } from "./routes";

export type TrustProxySetting = boolean | number | string | string[];

const TRUSTED_PROXY_PRESETS = new Set(["loopback", "linklocal", "uniquelocal"]);
const MAX_TRUSTED_PROXY_HOPS = 10;

function isValidProxyEntry(entry: string): boolean {
  if (TRUSTED_PROXY_PRESETS.has(entry.toLowerCase())) {
    return true;
  }

  const slashIndex = entry.indexOf("/");
  if (slashIndex === -1) {
    return isIP(entry) !== 0;
  }

  const addr = entry.slice(0, slashIndex);
  const prefixText = entry.slice(slashIndex + 1);
  if (!/^\d+$/.test(prefixText)) {
    return false;
  }
  const ipVersion = isIP(addr);
  const prefix = Number(prefixText);
  if (ipVersion === 4) {
    return prefix >= 0 && prefix <= 32;
  }
  if (ipVersion === 6) {
    return prefix >= 0 && prefix <= 128;
  }
  return false;
}

/**
 * Parses TRUST_PROXY safely without ever allowing blind `true` or wildcard `*`
 * (which would let clients spoof X-Forwarded-For and bypass IP rate limiting).
 */
export function parseTrustProxy(raw: string | undefined): TrustProxySetting {
  if (raw === undefined) {
    return false;
  }

  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.toLowerCase() === "false" || trimmed === "0") {
    return false;
  }

  if (trimmed.toLowerCase() === "true" || trimmed === "*") {
    throw new Error(
      "Invalid TRUST_PROXY: blind 'true' or '*' is unsafe. Configure 'false', a hop count (1-10), a named subnet (loopback, linklocal, uniquelocal), or explicit IP/CIDR entries."
    );
  }

  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (!Number.isSafeInteger(hops) || hops > MAX_TRUSTED_PROXY_HOPS) {
      throw new Error(
        `Invalid TRUST_PROXY hop count: expected an integer between 0 and ${MAX_TRUSTED_PROXY_HOPS}.`
      );
    }
    return hops === 0 ? false : hops;
  }

  const entries = trimmed
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (entries.length === 0 || entries.some((entry) => !isValidProxyEntry(entry))) {
    throw new Error(
      "Invalid TRUST_PROXY: expected 'false', a hop count (1-10), a named subnet (loopback, linklocal, uniquelocal), or valid IP/CIDR entries."
    );
  }

  return entries.length === 1 ? entries[0] : entries;
}

export interface CreateAppOptions {
  trustProxy?: TrustProxySetting;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set(
    "trust proxy",
    options.trustProxy ?? parseTrustProxy(process.env.TRUST_PROXY)
  );

  app.use(helmet());
  app.use(cors(corsOptions));
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: true }));

  app.use("/api", apiRouter);

  app.use(notFoundMiddleware);
  app.use(errorMiddleware);

  return app;
}

export const app = createApp();
