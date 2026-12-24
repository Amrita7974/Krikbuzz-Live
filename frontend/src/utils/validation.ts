import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
  password: z
    .string()
    .min(1, "Password is required.")
    .max(72, "Password must be 72 characters or fewer."),
});

export type LoginFormValues = z.infer<typeof loginSchema>;

export const signupSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Full name must be at least 2 characters.")
      .max(100, "Full name must be under 100 characters."),
    email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
    password: z
      .string()
      .min(8, "Password must be at least 8 characters.")
      .max(72, "Password must be 72 characters or fewer."),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords do not match.",
  });

export type SignupFormValues = z.infer<typeof signupSchema>;

export const predictionSchema = z.object({
  inningsNumber: z.number().int().min(1).max(4),
  overNumber: z.number().int().min(1).max(100),
  predictedRuns: z
    .number({ error: "Enter a numeric run prediction." })
    .int("Runs must be a whole number.")
    .min(0, "Runs cannot be negative.")
    .max(36, "Maximum runs in a standard over is 36."),
});

export type PredictionFormValues = z.infer<typeof predictionSchema>;

export const chatMessageSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, "Type a message before sending.")
    .max(300, "Messages must be 300 characters or fewer."),
});

export type ChatMessageFormValues = z.infer<typeof chatMessageSchema>;

export const askMatchSchema = z.object({
  question: z
    .string()
    .trim()
    .min(3, "Ask a question with at least 3 characters.")
    .max(400, "Questions must be 400 characters or fewer."),
});

export type AskMatchFormValues = z.infer<typeof askMatchSchema>;
