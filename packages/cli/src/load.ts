import type { Capability } from "@route-sdk/core"
import { createJiti } from "jiti"
import { existsSync, readdirSync, statSync } from "node:fs"
import { join, relative, resolve } from "node:path"

export interface LoadOptions {
  /** The app's root. Defaults to the current directory. */
  cwd?: string
  /** A directory whose files each default-export one capability. Defaults to `server/capabilities`. */
  dir?: string
  /** Instead of `dir`: a module that exports `capabilities` (an array), or default-exports one. */
  entry?: string
}

export interface LoadedCapability {
  capability: Capability
  /** The file it came from, relative to `cwd`. */
  file: string
}

const SOURCE = /\.(ts|mts|js|mjs)$/
const SKIP = /(\.d\.ts|\.(test|spec)\.[mc]?[jt]s)$/

/** Every source file under `dir`, sorted, skipping declarations and tests. */
function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((name) => join(dir, name))
    .filter(
      (file) => SOURCE.test(file) && !SKIP.test(file) && !file.includes("node_modules") && statSync(file).isFile(),
    )
    .toSorted()
}

const isCapability = (value: unknown): value is Capability =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { id?: unknown }).id === "string" &&
  ((value as { kind?: unknown }).kind === "action" || (value as { kind?: unknown }).kind === "query")

/**
 * Import the app's capabilities with jiti, so TypeScript works without a build (docs/design/010 §3). Throws when a
 * file in `dir` doesn't default-export a capability: `validate` must never pass by skipping one.
 */
export async function loadCapabilities(options: LoadOptions = {}): Promise<LoadedCapability[]> {
  const cwd = resolve(options.cwd ?? ".")
  const jiti = createJiti(join(cwd, "route-sdk.config.ts"), { interopDefault: true, moduleCache: false })
  const shown = (file: string) => relative(cwd, file) || file

  if (options.entry) {
    const file = resolve(cwd, options.entry)
    const loaded = await jiti.import<Record<string, unknown>>(file)
    const list = Array.isArray(loaded.capabilities) ? loaded.capabilities : loaded.default
    if (!Array.isArray(list)) {
      throw new TypeError(`${shown(file)} must export \`capabilities\`, an array of capabilities.`)
    }
    return list.map((capability, index) => {
      if (!isCapability(capability)) {
        throw new TypeError(`${shown(file)}: capabilities[${index}] isn't a capability (made with define*).`)
      }
      return { capability, file: shown(file) }
    })
  }

  const dir = resolve(cwd, options.dir ?? "server/capabilities")
  if (!existsSync(dir)) throw new Error(`No capabilities directory at ${shown(dir)}. Pass --dir or --entry.`)
  const result: LoadedCapability[] = []
  for (const file of sourceFiles(dir)) {
    const capability = await jiti.import(file, { default: true })
    if (!isCapability(capability)) {
      throw new TypeError(`${shown(file)} doesn't default-export a capability (made with define*).`)
    }
    result.push({ capability, file: shown(file) })
  }
  return result
}
