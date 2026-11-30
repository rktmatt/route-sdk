import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"

/** A testing manual: one journey in plain language, for agents to run (docs/design/013). */
export interface Manual {
  file: string
  title: string
  /** Test values the journey uses that must never reach the agent's side. */
  secrets: string[]
}

export interface Leak {
  /** The manual whose secret it is. */
  file: string
  secret: string
  workflowId: string
  seq: number
  type: string
  /** Where in the event, such as `data.output.note`. */
  path: string
}

export interface ManualsReport {
  manuals: Manual[]
  /** How many workflows were read, as the agent sees them. */
  workflows: number
  leaks: Leak[]
  /** Why the check couldn't pass even without leaks, such as no workflow to read. */
  errors: string[]
}

const unquote = (value: string) => value.trim().replace(/^(["'])(.*)\1$/, "$2")

/** Reads `title` and `secrets` from a manual's front matter: `secrets: [a, "b"]` or a `- item` list. */
export function parseManual(text: string, file: string): Manual {
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? ""
  const lines = front.split(/\r?\n/)
  let title = ""
  const secrets: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ""
    const field = /^(\w+):\s*(.*)$/.exec(line)
    if (!field) continue
    const [, key, value = ""] = field
    if (key === "title") title = unquote(value)
    if (key !== "secrets") continue
    if (value.startsWith("[")) {
      const items = value.replace(/^\[|\]$/g, "")
      for (const [, double, single, bare] of items.matchAll(/\s*(?:"([^"]*)"|'([^']*)'|([^,]+))/g)) {
        const item = double ?? single ?? bare?.trim()
        if (item) secrets.push(item)
      }
    } else {
      for (let j = i + 1; j < lines.length && /^\s+-\s/.test(lines[j] ?? ""); j++) {
        secrets.push(unquote((lines[j] ?? "").replace(/^\s+-\s/, "")))
      }
    }
  }
  return { file, title: title || file, secrets }
}

/** Every `*.md` under `dir`, as manuals. */
export function readManuals(dir: string, cwd: string = process.cwd()): Manual[] {
  const root = join(cwd, dir)
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".md"))
    .toSorted()
    .map((file) => parseManual(readFileSync(join(root, file), "utf8"), relative(cwd, join(root, file))))
}

/** Where `value` appears in `node`, inside any string or key, as paths. */
function find(node: unknown, value: string, path: string): string[] {
  if (typeof node === "string") return node.includes(value) ? [path] : []
  if (!node || typeof node !== "object") return []
  return Object.entries(node).flatMap(([key, child]) => {
    const at = Array.isArray(node) ? `${path}[${key}]` : path ? `${path}.${key}` : key
    return [...(!Array.isArray(node) && key.includes(value) ? [`${at} (key)`] : []), ...find(child, value, at)]
  })
}

export interface CheckOptions {
  /** The inspector link the dev server printed, with its `?token=`. */
  inspector: string
  /** Only workflows updated at or after this ISO time, such as when the run started. */
  since?: string
  fetch?: typeof fetch
}

interface Listed {
  listing: boolean
  workflows?: { workflowId: string; updatedAt: string }[]
  cursor?: string
}

/**
 * Reads every workflow the inspector lists, as the agent sees it, and looks for each manual's secrets. A secret there
 * means the agent's side received what only the person should have.
 */
export async function checkManuals(manuals: Manual[], options: CheckOptions): Promise<ManualsReport> {
  const link = new URL(options.inspector)
  const token = link.searchParams.get("token")
  const base = `${link.origin}${link.pathname.replace(/\/+$/, "")}`
  const fetchImpl = options.fetch ?? fetch
  const get = async <T>(path: string): Promise<T> => {
    const response = await fetchImpl(`${base}${path}`, {
      headers: token ? { cookie: `route_sdk_inspector=${token}` } : {},
    })
    if (!response.ok) {
      throw new Error(`The inspector answered ${response.status} for ${base}${path}: ${await response.text()}`)
    }
    return (await response.json()) as T
  }

  const ids: string[] = []
  let cursor: string | undefined
  do {
    const page = await get<Listed>(`/api/workflows${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`)
    if (!page.listing) throw new Error("This store can't list its workflows, so the inspector can't check them.")
    for (const workflow of page.workflows ?? []) {
      if (!options.since || workflow.updatedAt >= options.since) ids.push(workflow.workflowId)
    }
    cursor = page.cursor
  } while (cursor)

  const leaks: Leak[] = []
  for (const workflowId of ids) {
    const { events } = await get<{ events: { seq: number; type: string }[] }>(
      `/api/workflows/${encodeURIComponent(workflowId)}?audience=agent`,
    )
    for (const manual of manuals) {
      for (const secret of manual.secrets) {
        for (const event of events) {
          for (const path of find(event, secret, "")) {
            leaks.push({ file: manual.file, secret, workflowId, seq: event.seq, type: event.type, path })
          }
        }
      }
    }
  }

  const errors: string[] = []
  if (!manuals.length) errors.push("No manuals found.")
  if (!ids.length) {
    errors.push(`No workflow recorded${options.since ? ` since ${options.since}` : ""}: did the run happen?`)
  }
  return { manuals, workflows: ids.length, leaks, errors }
}

export function formatManualsReport(report: ManualsReport): string {
  const lines = [
    `${report.manuals.length} manual${report.manuals.length === 1 ? "" : "s"}, ${report.manuals.reduce((n, m) => n + m.secrets.length, 0)} secrets, ${report.workflows} workflow${report.workflows === 1 ? "" : "s"} read as the agent sees them.`,
  ]
  for (const manual of report.manuals) {
    if (!manual.secrets.length) lines.push(`  ${manual.file}: no secrets listed, nothing to check`)
  }
  for (const leak of report.leaks) {
    lines.push(
      `  LEAK ${leak.file}: "${leak.secret}" reached the agent in ${leak.workflowId} #${leak.seq} ${leak.type}, at ${leak.path}`,
    )
  }
  for (const error of report.errors) lines.push(`  ${error}`)
  if (!report.leaks.length && !report.errors.length) lines.push("  No secret reached the agent.")
  return lines.join("\n")
}
