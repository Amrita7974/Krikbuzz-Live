import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { corsOptions } from "./config/cors";
import { errorMiddleware, notFoundMiddleware } from "./middlewares";
import { apiRouter } from "./routes";

export function createApp(): Express {
  const app = express();
  app.disable("x-powered-by");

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
