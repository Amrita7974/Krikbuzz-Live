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

export const PREDICTION_BUCKETS = ["0-5", "6-10", "11+"] as const;

export const predictionSchema = z.object({
  innings: z
    .number({ error: "Enter a valid innings number." })
    .int("Innings must be a whole number.")
    .min(1, "Innings must be at least 1.")
    .max(100, "Innings is out of range."),
  over: z
    .number({ error: "Enter a valid over number." })
    .int("Over must be a whole number.")
    .min(1, "Over must be at least 1.")
    .max(100, "Over is out of range."),
  bucket: z.enum(PREDICTION_BUCKETS, {
    error: "Select a run bucket: 0-5, 6-10, or 11+.",
  }),
});

export type PredictionFormValues = z.infer<typeof predictionSchema>;

export const chatMessageSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "Type a message before sending.")
    .max(500, "Messages must be 500 characters or fewer."),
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
