import { z } from "zod";

const MAX_BCRYPT_PASSWORD_BYTES = 72;

function hasSafeBcryptByteLength(password: string): boolean {
  return Buffer.byteLength(password, "utf8") <= MAX_BCRYPT_PASSWORD_BYTES;
}

const normalizedEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(255, "Email must be 255 characters or fewer")
  .pipe(z.email("Enter a valid email address"));

// Public signup intentionally omits `role`; any client-supplied role is ignored
// and never forwarded to the service or repository layer.
export const signupSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name must be 100 characters or fewer"),
  email: normalizedEmailSchema,
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(MAX_BCRYPT_PASSWORD_BYTES, "Password must be 72 characters or fewer")
    .refine(hasSafeBcryptByteLength, {
      message: "Password must be 72 bytes or fewer",
    }),
});

export const loginSchema = z.object({
  email: normalizedEmailSchema,
  password: z
    .string()
    .min(1, "Password is required")
    .max(MAX_BCRYPT_PASSWORD_BYTES, "Invalid email or password")
    .refine(hasSafeBcryptByteLength, {
      message: "Invalid email or password",
    }),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
