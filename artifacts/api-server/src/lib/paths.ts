import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "./logger";

/**
 * Upload directories used to be built with `path.join(process.cwd(),
 * "artifacts", "api-server", ...)`, which silently assumed the server was
 * started from the repo root. It isn't — `.replit` runs it with
 * `cwd = ./artifacts/api-server`, so every upload actually landed in the
 * doubled path `artifacts/api-server/artifacts/api-server/uploads*`.
 *
 * That was self-consistent (writes and reads shared the constant) but
 * fragile: starting the server from anywhere else moved the whole store,
 * making every previously uploaded file 404 while new ones wrote fine.
 * `signatures.ts` had drifted to a third convention on top of that.
 *
 * Paths are now anchored to the artifact directory itself, so they resolve
 * identically no matter where the process was launched from.
 */
function findArtifactRoot(): string {
  // Walk up until we find the directory holding this package's package.json.
  // Correct both for the esbuild bundle (<artifact>/dist/index.mjs) and for
  // running straight from source (<artifact>/src/lib/paths.ts).
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 10; i++) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // Should be unreachable; falling back to cwd preserves the old behaviour
  // rather than crashing the server on boot.
  logger.warn("Could not locate artifact root; falling back to process.cwd()");
  return process.cwd();
}

export const ARTIFACT_ROOT: string = findArtifactRoot();

/**
 * Moves any files sitting in a legacy location into `target`, once. Existing
 * deployments have real uploads under the old doubled path, and their disk is
 * not this disk — so the migration has to happen wherever the server boots,
 * not as a one-off local `mv`.
 *
 * Deliberately non-fatal: a failed migration must never stop the server from
 * starting. Worst case the old files stay put and are reported here.
 */
function migrateLegacyUploads(legacy: string, target: string): void {
  if (legacy === target) return;
  let entries: string[];
  try {
    if (!fs.existsSync(legacy) || !fs.statSync(legacy).isDirectory()) return;
    entries = fs.readdirSync(legacy);
  } catch {
    return;
  }
  let moved = 0;
  for (const name of entries) {
    const from = path.join(legacy, name);
    const to = path.join(target, name);
    try {
      // Never clobber a file already at the destination — if both exist the
      // destination is the live one, so leave the legacy copy behind for
      // manual inspection instead of overwriting.
      if (fs.existsSync(to)) continue;
      if (fs.statSync(from).isDirectory()) continue; // e.g. uploads/signatures
      fs.renameSync(from, to);
      moved++;
    } catch (err) {
      logger.warn({ err, from, to }, "Could not migrate upload");
    }
  }
  if (moved > 0) {
    logger.info({ legacy, target, moved }, "Migrated uploads to artifact-anchored path");
  }
}

/**
 * Resolves an upload directory against the artifact root, creating it and
 * pulling across anything left in the pre-fix locations.
 */
export function uploadDir(...segments: string[]): string {
  const target = path.join(ARTIFACT_ROOT, ...segments);
  fs.mkdirSync(target, { recursive: true });

  // The two shapes that existed before this was centralised.
  migrateLegacyUploads(
    path.join(process.cwd(), "artifacts", "api-server", ...segments),
    target,
  );
  migrateLegacyUploads(path.join(process.cwd(), ...segments), target);

  return target;
}
