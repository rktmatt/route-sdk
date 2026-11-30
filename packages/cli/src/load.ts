import type { Capability } from "@route-sdk/core"
import { getTsconfig, parseTsconfig } from "get-tsconfig"
import { createJiti } from "jiti"
import { existsSync, readdirSync, statSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"

export interface LoadOptions {
  /** The app's root. Defaults to the current directory. */
  cwd?: string
  /** A directory whose files each default-export one capability. Defaults to `server/capabilities`. */
  dir?: string
  /** Instead of `dir`: a module that exports `capabilities` (an array), or default-exports one. */
  entry?: string
  /**
   * The tsconfig whose `paths` become import aliases (`~~/server/utils/db`, `@/lib/db`). Defaults to Nuxt's
   * `.nuxt/tsconfig.server.json` when there is one, else the app's `tsconfig.json`.
   */
  tsconfig?: string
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
 * The app's `paths` as jiti aliases: `"~~/*": ["../*"]` gives `~~` → the app's root. Paths into `node_modules` are
 * left out: packages resolve as they do at run time, and Nuxt maps some to their type folders.
 */
export function aliasesOf(cwd: string, tsconfig?: string): Record<string, string> {
  const nuxt = join(cwd, ".nuxt", "tsconfig.server.json")
  const found = tsconfig
    ? { path: resolve(cwd, tsconfig), config: parseTsconfig(resolve(cwd, tsconfig)) }
    : existsSync(nuxt)
      ? { path: nuxt, config: parseTsconfig(nuxt) }
      : getTsconfig(cwd)
  if (!found) return {}
  const { baseUrl, paths = {} } = found.config.compilerOptions ?? {}
  const base = resolve(dirname(found.path), baseUrl ?? ".")
  const aliases: Record<string, string> = {}
  for (const [pattern, [target] = []] of Object.entries(paths)) {
    if (!target) continue
    const to = resolve(base, target.replace(/\/?\*$/, ""))
    if (to.split(sep).includes("node_modules")) continue
    aliases[pattern.replace(/\/?\*$/, "")] ??= to
  }
  return aliases
}

/**
 * Import the app's capabilities with jiti, so TypeScript works without a build (docs/design/010 §3). Throws when a
 * file in `dir` doesn't default-export a capability: `validate` must never pass by skipping one.
 */
export async function loadCapabilities(options: LoadOptions = {}): Promise<LoadedCapability[]> {
  const cwd = resolve(options.cwd ?? ".")
  const jiti = createJiti(join(cwd, "route-sdk.config.ts"), {
    interopDefault: true,
    moduleCache: false,
    alias: aliasesOf(cwd, options.tsconfig),
  })
  const shown = (file: string) => relative(cwd, file) || file
  const nuxtUnprepared =
    ["ts", "js", "mjs", "mts"].some((ext) => existsSync(join(cwd, `nuxt.config.${ext}`))) &&
    !existsSync(join(cwd, ".nuxt"))
  const load = async <T>(file: string, importing: () => Promise<T>): Promise<T> => {
    try {
      return await importing()
    } catch (error) {
      if (!nuxtUnprepared || !(error instanceof Error)) throw error
      throw new Error(`${shown(file)}: ${error.message}\nRun \`nuxt prepare\` first: its aliases come from .nuxt/.`, {
        cause: error,
      })
    }
  }

  if (options.entry) {
    const file = resolve(cwd, options.entry)
    const loaded = await load(file, () => jiti.import<Record<string, unknown>>(file))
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
    const capability = await load(file, () => jiti.import(file, { default: true }))
    if (!isCapability(capability)) {
      throw new TypeError(`${shown(file)} doesn't default-export a capability (made with define*).`)
    }
    result.push({ capability, file: shown(file) })
  }
  return result
}
