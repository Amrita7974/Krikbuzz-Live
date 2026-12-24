import type { Request, Response } from "express";
import { authService as defaultAuthService } from "../services/auth.service";
import { createUnauthorizedError } from "../utils/errors";
import type { LoginInput, SignupInput } from "../validators/auth.validator";

type AuthServiceContract = Pick<
  typeof defaultAuthService,
  "signup" | "login" | "getCurrentUser"
>;

export function createAuthController(
  service: AuthServiceContract = defaultAuthService
) {
  return {
    async signup(req: Request, res: Response): Promise<void> {
      const input = req.body as SignupInput;
      const result = await service.signup(input);
      // Matches the challenge contract directly: { token, user }.
      res.status(201).json(result);
    },

    async login(req: Request, res: Response): Promise<void> {
      const input = req.body as LoginInput;
      const result = await service.login(input);
      // Matches the challenge contract directly: { token, user }.
      res.status(200).json(result);
    },

    async me(req: Request, res: Response): Promise<void> {
      if (!req.user) {
        throw createUnauthorizedError("Authentication required");
      }
      const user = await service.getCurrentUser(req.user.id);
      res.status(200).json({ user });
    },
  };
}

export const authController = createAuthController();
