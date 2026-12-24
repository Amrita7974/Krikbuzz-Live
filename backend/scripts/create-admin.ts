import readline from "node:readline";
import { Writable } from "node:stream";
import bcrypt from "bcrypt";
import { z } from "zod";
import { disconnectDatabase, prisma } from "../src/config/database";
import { UserRole as DbUserRole } from "../src/generated/prisma/enums";
import { BCRYPT_ROUNDS } from "../src/services/auth.service";

const adminProvisionSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().toLowerCase().max(255).pipe(z.email()),
  password: z
    .string()
    .min(12, "Admin password must be at least 12 characters long")
    .max(72, "Admin password must be 72 characters or fewer")
    .refine((value) => Buffer.byteLength(value, "utf8") <= 72, {
      message: "Admin password must be 72 bytes or fewer",
    }),
});

function promptLine(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    let muted = false;
    const output = new Writable({
      write(chunk, encoding, callback) {
        if (!muted) {
          process.stdout.write(chunk, encoding);
        }
        callback();
      },
    });

    const rl = readline.createInterface({
      input: process.stdin,
      output,
      terminal: true,
    });

    process.stdout.write(question);
    muted = hidden;

    rl.question("", (answer) => {
      muted = false;
      if (hidden) process.stdout.write("\n");
      rl.close();
      resolve(answer);
    });
  });
}

async function readCredentials(): Promise<{
  name: string;
  email: string;
  password: string;
}> {
  const envName = process.env.ADMIN_NAME;
  const envEmail = process.env.ADMIN_EMAIL;
  const envPassword = process.env.ADMIN_PASSWORD;

  if (envName && envEmail && envPassword) {
    return { name: envName, email: envEmail, password: envPassword };
  }

  if (!process.stdin.isTTY) {
    throw new Error(
      "Provide ADMIN_NAME, ADMIN_EMAIL, and ADMIN_PASSWORD environment variables in non-interactive mode."
    );
  }

  const name = envName ?? (await promptLine("Admin full name: "));
  const email = envEmail ?? (await promptLine("Admin email: "));
  const password = envPassword ?? (await promptLine("Admin password (min 12 chars): ", true));

  return { name, email, password };
}

async function main(): Promise<void> {
  try {
    const raw = await readCredentials();
    const parsed = adminProvisionSchema.safeParse(raw);
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
        .join("\n");
      throw new Error(`Invalid admin input:\n${issues}`);
    }

    const { name, email, password } = parsed.data;
    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true, role: true },
    });

    if (existing) {
      if (existing.role === DbUserRole.ADMIN) {
        console.log(`Admin account already exists for ${email}. No changes made.`);
        return;
      }

      if (process.env.PROMOTE_EXISTING_ADMIN !== "true") {
        throw new Error(
          `A FAN account already exists for ${email}. Set PROMOTE_EXISTING_ADMIN=true to explicitly promote it.`
        );
      }

      await prisma.user.update({
        where: { id: existing.id },
        data: { role: DbUserRole.ADMIN },
        select: { id: true, email: true, role: true },
      });
      console.log(`Promoted existing account ${email} to ADMIN.`);
      return;
    }

    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await prisma.user.create({
      data: {
        name,
        email,
        passwordHash,
        role: DbUserRole.ADMIN,
      },
      select: { id: true },
    });

    console.log(`Created ADMIN account for ${email}.`);
  } finally {
    await disconnectDatabase();
  }
}

main().catch((error: unknown) => {
  const safeMessage =
    error instanceof Error
      ? error.message.replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, "[REDACTED_URL]")
      : "Unknown error";
  console.error("Failed to provision admin:", safeMessage);
  process.exit(1);
});
