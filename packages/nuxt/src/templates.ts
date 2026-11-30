import { basename } from "node:path"

/** Glob for files that may hold a capability. */
export const CAPABILITY_GLOB = "**/*.{ts,js,mjs}"

/**
 * Whether a file under the capabilities directory defines a capability. Leaves out type declarations, tests, and
 * files or folders whose name starts with `_`, Nuxt's convention for files a scanner ignores.
 */
export function isCapabilityFile(relativePath: string): boolean {
  const parts = relativePath.split(/[\\/]/)
  if (parts.some((part) => part.startsWith("_"))) return false
  const name = basename(relativePath)
  return !/\.d\.[cm]?ts$/.test(name) && !/\.(test|spec)\.[cm]?[jt]s$/.test(name)
}

/**
 * The `#route-sdk/capabilities` module: one import per file, each checked at startup, so a file without a
 * default-exported capability is named instead of failing later with an unrelated error.
 */
export function capabilitiesTemplate(files: readonly { file: string; label: string }[]): string {
  const imports = files.map(({ file }, i) => `import c${i} from ${JSON.stringify(file)}`)
  const entries = files.map(({ label }, i) => `[c${i}, ${JSON.stringify(label)}]`)
  return [
    ...imports,
    `const files = [${entries.join(", ")}]`,
    "for (const [capability, label] of files) {",
    '  if (!capability || typeof capability !== "object" || typeof capability.id !== "string" || !capability.kind) {',
    "    throw new TypeError(`Route SDK: ${label} has no default-exported capability. Export one with defineQuery, defineAction or defineWorkflow, or prefix the file name with _ to skip it.`)",
    "  }",
    "}",
    "export const capabilities = files.map(([capability]) => capability)",
    "",
  ].join("\n")
}

/** Convention files the module looks for in each server directory. Adding or removing one needs a restart. */
export function conventionFiles(options: {
  contextFile: string
  storeFile: string
  grantsFile: string
  eventsFile: string
  idempotencyFile: string
}): string[] {
  return [options.contextFile, options.storeFile, options.grantsFile, options.eventsFile, options.idempotencyFile]
}
