import { toManifestEntry, type Capability, type FieldPolicy } from "@route-sdk/core"
import { looksSecret } from "./secrets.ts"

export type FindingCode =
  | "no-permission"
  | "unmarked-secret"
  | "nested-secret"
  | "open-permission"
  | "draft"
  | "duplicate"
  | "no-schema"

export interface Finding {
  level: "error" | "warning"
  code: FindingCode
  /** The capability's id, or the file it came from when it has none. */
  capability: string
  message: string
  /** The input field, as a path: `cardNumber`, `billing.cardNumber`, `cards[].cvc`. */
  field?: string
}

export interface ValidationReport {
  /** How many capabilities were checked. */
  checked: number
  errors: Finding[]
  warnings: Finding[]
}

export interface ValidateOptions {
  /** Drafts are errors, not warnings. */
  strict?: boolean
}

type JsonSchema = Record<string, unknown>

/** Every field path in an input's JSON Schema, with how deep it is (0 = top level). */
function fieldPaths(schema: unknown, prefix = "", depth = 0): { path: string; name: string; depth: number }[] {
  if (!schema || typeof schema !== "object") return []
  const node = schema as JsonSchema
  const found: { path: string; name: string; depth: number }[] = []
  const properties = node.properties
  if (properties && typeof properties === "object") {
    for (const [name, child] of Object.entries(properties as Record<string, unknown>)) {
      const path = prefix ? `${prefix}.${name}` : name
      found.push({ path, name, depth }, ...fieldPaths(child, path, depth + 1))
    }
  }
  if (node.items) found.push(...fieldPaths(node.items, `${prefix}[]`, depth))
  for (const key of ["anyOf", "oneOf", "allOf"] as const) {
    const options = node[key]
    if (Array.isArray(options)) for (const option of options) found.push(...fieldPaths(option, prefix, depth))
  }
  return found
}

/** `() => true` in any of its usual spellings. */
function alwaysTrue(fn: unknown): boolean {
  if (typeof fn !== "function") return false
  const source = Function.prototype.toString.call(fn).replaceAll(/\s+/g, "")
  return (
    /^(async)?(\(\)|\(\{\}\)|_)=>(true|!0)$/.test(source) ||
    /^(async)?function\w*\(\)\{return(true|!0);?\}$/.test(source)
  )
}

/**
 * Check capabilities for the mistakes that leak data (docs/design/010 §3): no `permission`, or a secret-looking
 * input field without `secret: true`. An explicit `secret: false` marks a field as reviewed.
 */
export function validate(capabilities: readonly Capability[], options: ValidateOptions = {}): ValidationReport {
  const errors: Finding[] = []
  const warnings: Finding[] = []
  const report = (finding: Finding) => (finding.level === "error" ? errors : warnings).push(finding)
  const seen = new Set<string>()

  for (const capability of capabilities) {
    const id = capability.id
    const key = `${id}@${capability.version}`
    if (seen.has(key)) {
      report({
        level: "error",
        code: "duplicate",
        capability: id,
        message: `Defined twice at version ${capability.version}.`,
      })
    }
    seen.add(key)

    if (typeof capability.permission !== "function") {
      report({
        level: "error",
        code: "no-permission",
        capability: id,
        message: "Has no permission function: add `permission: ({ principal }) => …`.",
      })
    } else if ((capability.owner === "agent" || capability.owner === "shared") && alwaysTrue(capability.permission)) {
      report({
        level: "warning",
        code: "open-permission",
        capability: id,
        message: `Owner "${capability.owner}" with \`permission: () => true\`: any caller, signed in or not, may use it.`,
      })
    }

    if (capability.draft) {
      report({
        level: options.strict ? "error" : "warning",
        code: "draft",
        capability: id,
        message: "Still a draft: the server leaves it out until `draft: true` is deleted.",
      })
    }

    const schema = toManifestEntry(capability).inputSchema
    if (!schema) {
      report({
        level: "warning",
        code: "no-schema",
        capability: id,
        message: "Its input schema gives no JSON Schema, so its fields can't be checked for secrets.",
      })
      continue
    }
    const policies: Record<string, FieldPolicy | undefined> = capability.fields ?? {}
    for (const field of fieldPaths(schema)) {
      if (!looksSecret(field.name)) continue
      if (field.depth === 0) {
        if (policies[field.name]?.secret === undefined) {
          report({
            level: "error",
            code: "unmarked-secret",
            capability: id,
            field: field.path,
            message: `"${field.path}" looks like a secret: add \`fields: { ${field.name}: { secret: true } }\`, or \`secret: false\` once reviewed.`,
          })
        }
      } else {
        // A top-level field marked secret (or reviewed) covers everything inside it.
        const root = field.path.split(/[.[]/)[0] ?? field.path
        if (policies[root]?.secret !== undefined) continue
        report({
          level: "error",
          code: "nested-secret",
          capability: id,
          field: field.path,
          message: `"${field.path}" looks like a secret, but only top-level fields can be marked secret: move it to the top level, or add \`fields: { ${root}: { secret: true } }\`, which hides all of "${root}".`,
        })
      }
    }
  }
  return { checked: capabilities.length, errors, warnings }
}

/** The report as lines for a terminal. */
export function formatReport(report: ValidationReport): string {
  const line = (finding: Finding) =>
    `  ${finding.level === "error" ? "✖" : "⚠"} ${finding.capability}: ${finding.message} [${finding.code}]`
  const lines = [...report.errors.map(line), ...report.warnings.map(line)]
  const summary = `${report.checked} capabilit${report.checked === 1 ? "y" : "ies"} checked: ${report.errors.length} error${report.errors.length === 1 ? "" : "s"}, ${report.warnings.length} warning${report.warnings.length === 1 ? "" : "s"}.`
  return [...lines, summary].join("\n")
}
