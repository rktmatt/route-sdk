import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const TMP = join(dirname(fileURLToPath(import.meta.url)), ".tmp")

/**
 * A throwaway app under `test/.tmp`, inside this package so its files resolve `@route-sdk/core` and `zod` from
 * here. Returns its root and a cleanup.
 */
export function tempApp(files: Record<string, string>): { root: string; remove: () => void } {
  mkdirSync(TMP, { recursive: true })
  const root = mkdtempSync(join(TMP, "app-"))
  for (const [path, source] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), source)
  }
  return { root, remove: () => rmSync(root, { recursive: true, force: true }) }
}
