import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Loads env files if present so running `npm run dev:studio` from root or workspace
 * automatically picks up `FEATHERLESS_API_KEY` from `apps/web/.env.local` or `.env`.
 * Existing process.env values take precedence.
 */
export function loadStudioEnvFiles(): void {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const studioRoot = path.resolve(here, "..");
  const repoRoot = path.resolve(studioRoot, "../..");

  const candidates = [
    path.join(studioRoot, ".env.local"),
    path.join(studioRoot, ".env"),
    path.join(repoRoot, "apps/web/.env.local"),
    path.join(repoRoot, "apps/web/.env"),
    path.join(repoRoot, ".env.local"),
    path.join(repoRoot, ".env"),
  ];

  const loadEnv = (process as unknown as { loadEnvFile?: (filePath: string) => void }).loadEnvFile;
  if (typeof loadEnv !== "function") return;

  for (const filePath of candidates) {
    if (existsSync(filePath)) {
      try {
        loadEnv(filePath);
      } catch {
        // Ignore malformed optional env files
      }
    }
  }
}
