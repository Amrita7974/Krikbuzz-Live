import { Router } from "express";
import { authController } from "../controllers/auth.controller";
import {
  authenticate as defaultAuthenticate,
  loginRateLimiter,
  signupRateLimiter,
  validateRequest,
} from "../middlewares";
import { loginSchema, signupSchema } from "../validators/auth.validator";

export function createAuthRouter(
  controller: Pick<
    typeof authController,
    "signup" | "login" | "me"
  > = authController,
  options: {
    signupLimiter?: typeof signupRateLimiter;
    loginLimiter?: typeof loginRateLimiter;
    authenticate?: typeof defaultAuthenticate;
  } = {}
): Router {
  const router = Router();
  const signupLimiter = options.signupLimiter ?? signupRateLimiter;
  const loginLimiter = options.loginLimiter ?? loginRateLimiter;
  const authenticate = options.authenticate ?? defaultAuthenticate;

  router.post(
    "/signup",
    signupLimiter,
    validateRequest({ body: signupSchema }),
    controller.signup
  );

  router.post(
    "/login",
    loginLimiter,
    validateRequest({ body: loginSchema }),
    controller.login
  );

  router.get("/me", authenticate, controller.me);

  return router;
}

export const authRouter = createAuthRouter();
