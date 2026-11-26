import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, relative, resolve, sep } from "node:path"
import { parseSync } from "oxc-parser"
import { looksSecret, words } from "./secrets.ts"

export interface DiscoverOptions {
  /** The app's root. Defaults to the current directory. */
  cwd?: string
  /** Where drafts go, relative to `cwd`. Defaults to `server/capabilities`. */
  out?: string
  /** Report what would be written, write nothing. */
  dryRun?: boolean
}

export type Framework = "nuxt" | "next" | "sveltekit" | "server-function"

export interface Draft {
  id: string
  kind: "query" | "action"
  framework: Framework
  /** `GET`, `POST`, …, or `ANY` for a Nuxt handler without a method suffix, or `FUNCTION`. */
  method: string
  /** The URL path, or for a server function its export name. */
  route: string
  /** The file the endpoint is in, relative to `cwd`. */
  source: string
  /** The draft's file, relative to `cwd`. */
  file: string
  /** `written`, `dry-run`, or why it was skipped. */
  status: "written" | "dry-run" | "exists" | "id-taken"
  /** The generated source. */
  code: string
}

const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const
const VERB: Record<string, string> = {
  GET: "read",
  HEAD: "read",
  POST: "create",
  PUT: "replace",
  PATCH: "update",
  DELETE: "delete",
  ANY: "call",
}
const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  ".nuxt",
  ".output",
  ".next",
  ".svelte-kit",
  ".vercel",
  ".netlify",
  "dist",
  "build",
  "coverage",
])
const SOURCE = /\.(ts|mts|js|mjs|tsx|jsx)$/
const SKIP = /(\.d\.ts|\.(test|spec)\.[mc]?[jt]sx?)$/

/** One endpoint found in a file, before it has an id. */
interface Endpoint {
  framework: Framework
  method: string
  route: string
  /** Path segments the id is made from. */
  segments: string[]
  source: string
  description?: string
  input?: { code: string; fields: string[] }
}

function walk(dir: string, skip: string, found: string[] = []): string[] {
  const entries = readdirSync(dir, { withFileTypes: true }).toSorted((a, b) => (a.name < b.name ? -1 : 1))
  for (const entry of entries) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name) && path !== skip) walk(path, skip, found)
    } else if (SOURCE.test(entry.name) && !SKIP.test(entry.name)) {
      found.push(path)
    }
  }
  return found
}

/** `[id]` → `by-id`, `[...slug]` → `by-slug`, `(group)` → nothing: one id segment each. */
function idSegment(segment: string): string | undefined {
  if (/^\(.*\)$/.test(segment)) return undefined
  const dynamic = /^\[{1,2}(?:\.\.\.)?([^\]]+)\]{1,2}$/.exec(segment)
  const text = dynamic ? `by-${dynamic[1]}` : segment
  const kebab = words(text).join("-")
  if (!kebab) return undefined
  return /^[a-z]/.test(kebab) ? kebab : `n${kebab}`
}

function urlSegment(segment: string): string | undefined {
  if (/^\(.*\)$/.test(segment)) return undefined
  return segment.replace(/^\[\[?(?:\.\.\.)?([^\]]+)\]?\]$/, ":$1")
}

/** What kind of route file this is, from its path, or nothing. */
function classify(file: string): { framework: Exclude<Framework, "server-function">; parts: string[] } | undefined {
  const parts = file.split(sep)
  const at = (dir: string[]) => {
    for (let i = 0; i + dir.length <= parts.length; i++) {
      if (dir.every((name, j) => parts[i + j] === name)) return i + dir.length
    }
    return -1
  }
  const name = parts.at(-1) ?? ""
  if (/^\+server\.[jt]s$/.test(name)) {
    const start = at(["src", "routes"])
    if (start >= 0) return { framework: "sveltekit", parts: parts.slice(start, -1) }
  }
  if (/^route\.[jt]sx?$/.test(name)) {
    const start = Math.max(at(["src", "app"]), at(["app"]))
    if (start >= 0) return { framework: "next", parts: parts.slice(start, -1) }
  }
  for (const [dir, prefix] of [
    ["api", ["api"]],
    ["routes", []],
  ] as const) {
    const start = at(["server", dir])
    if (start >= 0) return { framework: "nuxt", parts: [...prefix, ...parts.slice(start)] }
  }
  return undefined
}

/* oxlint-disable typescript/no-explicit-any -- an ESTree walk: oxc-parser's node union is wider than this needs. */
type Node = any

/** The comment right above `start`, as plain text: JSDoc stars and `//` stripped. */
function leadingComment(source: string, comments: Node[], start: number): string | undefined {
  const before = comments.filter((comment) => comment.end <= start && !source.slice(comment.end, start).trim())
  const comment = before.at(-1)
  if (!comment) return undefined
  const text = String(comment.value)
    .split("\n")
    .map((line) => line.replace(/^\s*\*?\s?/, "").trim())
    .filter((line) => line && !line.startsWith("@"))
    .join(" ")
    .trim()
  return text || undefined
}

function children(node: Node): Node[] {
  const found: Node[] = []
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue
    if (Array.isArray(value)) found.push(...value.filter((item) => item && typeof item.type === "string"))
    else if (value && typeof value === "object" && typeof (value as Node).type === "string") found.push(value)
  }
  return found
}

function each(node: Node, visit: (node: Node) => void): void {
  visit(node)
  for (const child of children(node)) each(child, visit)
}

const isZObject = (node: Node) =>
  node.type === "CallExpression" &&
  node.callee?.type === "MemberExpression" &&
  node.callee.object?.type === "Identifier" &&
  node.callee.object.name === "z" &&
  node.callee.property?.name === "object" &&
  node.arguments?.[0]?.type === "ObjectExpression"

/** Identifiers the expression reads, other than `z` and property names: a copied schema would need them. */
function freeNames(node: Node): string[] {
  const names: string[] = []
  const visit = (current: Node, parent: Node, key: string) => {
    if (current.type === "Identifier") {
      const isKey = parent?.type === "Property" && key === "key" && !parent.computed
      const isMember = parent?.type === "MemberExpression" && key === "property" && !parent.computed
      if (!isKey && !isMember && current.name !== "z") names.push(current.name)
      return
    }
    for (const [childKey, value] of Object.entries(current)) {
      if (childKey === "parent") continue
      const list = Array.isArray(value) ? value : [value]
      for (const item of list) if (item && typeof item.type === "string") visit(item, current, childKey)
    }
  }
  visit(node, undefined, "")
  return names
}

/** The one self-contained `z.object({…})` literal in a file, if there is exactly one. */
function inputOf(source: string, program: Node): Endpoint["input"] {
  const found: Node[] = []
  each(program, (node) => {
    if (isZObject(node)) found.push(node)
  })
  // Nested z.object calls inside the outermost one don't count as separate schemas.
  const outer = found.filter(
    (node) => !found.some((other) => other !== node && other.start <= node.start && node.end <= other.end),
  )
  const [only] = outer
  if (outer.length !== 1 || !only || freeNames(only).length) return undefined
  const fields = (only.arguments[0].properties as Node[])
    .filter((property) => property.type === "Property" && !property.computed)
    .map((property) => (property.key.type === "Identifier" ? property.key.name : String(property.key.value)))
  return { code: source.slice(only.start, only.end), fields }
}

/** Exported names, each with the statement that exports it. */
function exportsOf(program: Node): { name: string; node: Node }[] {
  const found: { name: string; node: Node }[] = []
  for (const statement of program.body as Node[]) {
    if (statement.type !== "ExportNamedDeclaration") continue
    const declaration = statement.declaration
    if (declaration?.type === "FunctionDeclaration" && declaration.id) {
      found.push({ name: declaration.id.name, node: statement })
    } else if (declaration?.type === "VariableDeclaration") {
      for (const declarator of declaration.declarations as Node[]) {
        if (declarator.id?.type === "Identifier") found.push({ name: declarator.id.name, node: statement })
      }
    }
    for (const specifier of (statement.specifiers ?? []) as Node[]) {
      const name = specifier.exported?.name ?? specifier.exported?.value
      if (name) found.push({ name, node: statement })
    }
  }
  return found
}
/* oxlint-enable typescript/no-explicit-any */

/** The endpoints a file declares, from its path and its exports. */
export function endpointsOf(file: string, source: string, cwd: string): Endpoint[] {
  const shown = relative(cwd, file)
  const classified = classify(shown)
  const head = /^\s*(?:(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)*["']use server["']/.test(source)
  if (!classified && !head) return []

  const parsed = parseSync(file, source)
  if (parsed.errors.length) return []
  const { program, comments } = parsed
  const input = inputOf(source, program)
  const withInput = (endpoint: Endpoint): Endpoint => (input ? { ...endpoint, input } : endpoint)

  if (!classified) {
    const isDirective = program.body[0]?.type === "ExpressionStatement" && program.body[0].directive === "use server"
    if (!isDirective) return []
    const stem = shown.replace(SOURCE, "").split(sep).at(-1) ?? "actions"
    return exportsOf(program).map(({ name, node }) => {
      const description = leadingComment(source, comments, node.start)
      return withInput({
        framework: "server-function",
        method: "FUNCTION",
        route: name,
        segments: [stem, name],
        source: shown,
        ...(description ? { description } : {}),
      })
    })
  }

  const { framework, parts } = classified
  if (framework === "nuxt") {
    const last = parts.at(-1) ?? ""
    const match = /^(.*?)(?:\.(get|head|post|put|patch|delete))?\.[mc]?[jt]sx?$/.exec(last)
    const base = match?.[1] ?? last
    const method = match?.[2]?.toUpperCase() ?? "ANY"
    const route = [...parts.slice(0, -1), ...(base === "index" ? [] : [base])]
    const handler = (program.body as { type: string; start: number }[]).find(
      (statement) => statement.type === "ExportDefaultDeclaration",
    )
    if (!handler) return []
    const description = leadingComment(source, comments, handler.start)
    return [
      withInput({
        framework,
        method,
        route: `/${route.map(urlSegment).filter(Boolean).join("/")}`,
        segments: route.filter((segment) => segment !== "api"),
        source: shown,
        ...(description ? { description } : {}),
      }),
    ]
  }

  return exportsOf(program)
    .filter(({ name }) => (METHODS as readonly string[]).includes(name))
    .map(({ name, node }) => {
      const description = leadingComment(source, comments, node.start)
      return withInput({
        framework,
        method: name,
        route: `/${parts.map(urlSegment).filter(Boolean).join("/")}`,
        segments: parts.filter((segment) => segment !== "api"),
        source: shown,
        ...(description ? { description } : {}),
      })
    })
}

/** Ids already defined in the output directory, by a plain scan: no file there is imported. */
function existingIds(dir: string): Set<string> {
  const ids = new Set<string>()
  if (!existsSync(dir)) return ids
  for (const file of walk(dir, "")) {
    for (const match of readFileSync(file, "utf8").matchAll(/\bid:\s*["'`]([a-z][a-z0-9.-]*)["'`]/g)) {
      if (match[1]) ids.add(match[1])
    }
  }
  return ids
}

function draftCode(endpoint: Endpoint, id: string, kind: Draft["kind"]): string {
  const where =
    endpoint.framework === "server-function"
      ? `server function ${endpoint.route} (${endpoint.source})`
      : `${endpoint.method} ${endpoint.route} (${endpoint.source})`
  const define = kind === "query" ? "defineQuery" : "defineAction"
  const description = endpoint.description ?? `TODO: describe ${where.replace(/ \(.*\)$/, "")}.`
  const secrets = (endpoint.input?.fields ?? []).filter(looksSecret)
  const lines = [
    `// Draft from route-sdk discover: ${where}.`,
    "// Review it, then delete `draft: true`. Until then the server leaves it out (docs/design/010).",
    `import { ${define}, RouteError } from "@route-sdk/core"`,
    'import { z } from "zod"',
    "",
    `export default ${define}({`,
    `  id: ${JSON.stringify(id)},`,
    `  description: ${JSON.stringify(description)},`,
    "  draft: true,",
    endpoint.input ? `  input: ${endpoint.input.code},` : "  input: z.object({}), // TODO: the route's input.",
    ...(secrets.length
      ? [`  fields: { ${secrets.map((name) => `${JSON.stringify(name)}: { secret: true }`).join(", ")} },`]
      : []),
    "  // Closed by default: agents get a handoff, and see only the status of each field.",
    '  owner: "user",',
    "  permission: ({ principal }) => principal.authenticated,",
    "  handler: () => {",
    `    // TODO: call the code behind ${where.replace(/ \(.*\)$/, "")}.`,
    `    throw new RouteError("not_implemented", ${JSON.stringify(`${id} is a draft.`)}, 501)`,
    "  },",
    "})",
    "",
  ]
  return lines.join("\n")
}

/**
 * Scan the app's route files and server functions, and write one closed draft capability per endpoint
 * (docs/design/010 §2). Never overwrites a file, and skips ids that already exist.
 */
export function discover(options: DiscoverOptions = {}): Draft[] {
  const cwd = resolve(options.cwd ?? ".")
  const outDir = resolve(cwd, options.out ?? "server/capabilities")
  const endpoints = walk(cwd, outDir).flatMap((file) => endpointsOf(file, readFileSync(file, "utf8"), cwd))

  // A route's path is its id, unless it is one segment or shared by several methods: then the verb is added.
  const base = (endpoint: Endpoint) =>
    endpoint.segments
      .map(idSegment)
      .filter((segment): segment is string => Boolean(segment))
      .join(".")
  const counts = new Map<string, number>()
  for (const endpoint of endpoints) counts.set(base(endpoint), (counts.get(base(endpoint)) ?? 0) + 1)

  const taken = existingIds(outDir)
  const drafts: Draft[] = []
  for (const endpoint of endpoints) {
    let id = base(endpoint) || "app"
    if (endpoint.framework !== "server-function" && ((counts.get(id) ?? 0) > 1 || !id.includes("."))) {
      id = `${id}.${VERB[endpoint.method] ?? "call"}`
    }
    const kind: Draft["kind"] = endpoint.method === "GET" || endpoint.method === "HEAD" ? "query" : "action"
    const file = join(outDir, `${id.replaceAll(".", "-")}.ts`)
    const code = draftCode(endpoint, id, kind)
    let status: Draft["status"] = options.dryRun ? "dry-run" : "written"
    if (taken.has(id)) status = "id-taken"
    else if (existsSync(file)) status = "exists"
    else if (!options.dryRun) {
      mkdirSync(outDir, { recursive: true })
      writeFileSync(file, code, { flag: "wx" })
    }
    taken.add(id)
    drafts.push({
      id,
      kind,
      framework: endpoint.framework,
      method: endpoint.method,
      route: endpoint.route,
      source: endpoint.source,
      file: relative(cwd, file),
      status,
      code,
    })
  }
  return drafts
}
