import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Repository root, derived from this file's location so it is independent of process.cwd(). */
export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

export function repoPath(...segments: string[]): string {
  return join(repoRoot, ...segments);
}
