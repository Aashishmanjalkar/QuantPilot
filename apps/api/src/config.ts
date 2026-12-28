import { z } from "zod";

const optionalText = z
  .string()
  .optional()
  .transform((v) => v?.trim() || undefined);
const origin = z
  .string()
  .url()
  .transform((v) => new URL(v).origin);

// QP-STD-002/006: environment is external input; secrets only come from here.
const envSchema = z
  .object({
    PORT: z.coerce.number().int().positive().default(4000),
    // SQLite file, created on first start.
    DATABASE_PATH: z.string().min(1).default("data/quantpilot.db"),
    QUANT_URL: z.string().url(),
    QUANT_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
    // Comma-separated list of allowed browser origins.
    CORS_ORIGIN: z
      .string()
      .default("http://localhost:3000,http://127.0.0.1:3000")
      .transform((v) =>
        v
          .split(",")
          .map((o) => o.trim())
          .filter(Boolean),
      )
      .pipe(z.array(z.string().url()).min(1)),
    // Public addresses of the web app and of this API, used by Google sign-in.
    WEB_URL: origin.default("http://localhost:3000"),
    API_URL: origin.default("http://localhost:4000"),
    // Both or neither: without them only email sign-in is offered.
    GOOGLE_CLIENT_ID: optionalText,
    GOOGLE_CLIENT_SECRET: optionalText,
  })
  .refine((e) => !e.GOOGLE_CLIENT_ID === !e.GOOGLE_CLIENT_SECRET, {
    path: ["GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (set both or neither)"],
  });

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: Record<string, unknown> = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    // Report variable names only, never values.
    const names = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid environment configuration: ${names}`);
  }
  return parsed.data;
}

/** Where Google returns to; it must be registered on the Google OAuth client. */
export const googleRedirectUri = (config: Config) => `${config.API_URL}/api/auth/google/callback`;
