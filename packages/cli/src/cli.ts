#!/usr/bin/env node
import { parseArgs } from "node:util"
import { discover } from "./discover.ts"
import { formatInspect, inspect, inspectUrl } from "./inspect.ts"
import { loadCapabilities } from "./load.ts"
import { checkManuals, formatManualsReport, readManuals } from "./manuals.ts"
import { formatReport, validate } from "./validate.ts"

const HELP = `route-sdk <command> [options]

Commands:
  discover   Write draft capabilities from the app's route handlers and server functions.
             --out <dir>    where drafts go (default: server/capabilities)
             --dry-run      print what would be written
  validate   Fail when a capability lacks permission, or a secret-looking field lacks secret: true.
             --strict       drafts are errors
             --json         print the report as JSON
  inspect    Print the manifest, and discovery for a principal.
             --principal <json>   e.g. '{"authenticated":true,"userId":"u1"}' (default: anonymous)
             --actor agent|user   (default: agent)
             --query <text>       filter discovery
             --url <origin>       read a running app instead
             --json               print as JSON
  manuals check <dir>
             Fail when a testing manual's secret reached the agent's side of any workflow
             (docs/design/013). Reads the workflows through a running dev server's inspector.
             --inspector <link>   the inspector link the dev server printed, with its ?token=
             --since <iso time>   only workflows updated since, such as when the run started
             --json               print the report as JSON

Options for validate and inspect:
  --dir <dir>      capability files, one default export each (default: server/capabilities)
  --entry <file>   a module exporting \`capabilities\` instead
  --cwd <dir>      the app's root (default: .)
  --tsconfig <f>   whose paths become import aliases (default: .nuxt/tsconfig.server.json, else tsconfig.json)
`

/** A CLI prints its results: stdout is its output, not logging. */
const out = (text: string) => process.stdout.write(`${text}\n`)

async function manuals(args: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    options: { inspector: { type: "string" }, since: { type: "string" }, json: { type: "boolean" } },
    allowPositionals: true,
    strict: true,
  })
  const [action, dir] = positionals
  if (action !== "check" || !dir || !values.inspector) {
    out("Usage: route-sdk manuals check <dir> --inspector <link> [--since <iso time>] [--json]")
    return 2
  }
  const report = await checkManuals(readManuals(dir), {
    inspector: values.inspector,
    ...(values.since ? { since: values.since } : {}),
  })
  out(values.json ? JSON.stringify(report, null, 2) : formatManualsReport(report))
  return report.leaks.length || report.errors.length ? 1 : 0
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv
  if (command === "manuals" && !rest.some((arg) => arg === "--help" || arg === "-h")) return manuals(rest)
  const { values } = parseArgs({
    args: rest,
    options: {
      cwd: { type: "string" },
      dir: { type: "string" },
      entry: { type: "string" },
      out: { type: "string" },
      "dry-run": { type: "boolean" },
      strict: { type: "boolean" },
      json: { type: "boolean" },
      principal: { type: "string" },
      actor: { type: "string" },
      query: { type: "string" },
      url: { type: "string" },
      tsconfig: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    strict: true,
  })
  if (values.help || command === "help" || command === "--help" || command === "-h") {
    out(HELP)
    return 0
  }
  const load = () =>
    loadCapabilities({
      ...(values.cwd ? { cwd: values.cwd } : {}),
      ...(values.dir ? { dir: values.dir } : {}),
      ...(values.entry ? { entry: values.entry } : {}),
      ...(values.tsconfig ? { tsconfig: values.tsconfig } : {}),
    })

  switch (command ?? "") {
    case "discover": {
      const drafts = discover({
        ...(values.cwd ? { cwd: values.cwd } : {}),
        ...(values.out ? { out: values.out } : {}),
        dryRun: Boolean(values["dry-run"]),
      })
      if (values.json) {
        out(JSON.stringify(drafts, null, 2))
        return 0
      }
      if (!drafts.length) out("No route handlers or server functions found.")
      const label = {
        written: "wrote",
        "dry-run": "would write",
        exists: "skipped, file exists",
        "id-taken": "skipped, id exists",
      }
      for (const draft of drafts) {
        out(
          `  ${draft.id} (${draft.kind}) ← ${draft.method} ${draft.route} in ${draft.source}: ${label[draft.status]} ${draft.file}`,
        )
      }
      const written = drafts.filter((draft) => draft.status === "written").length
      if (written)
        out(`\n${written} draft${written === 1 ? "" : "s"} written. Review each, then delete \`draft: true\`.`)
      return 0
    }
    case "validate": {
      const report = validate(
        (await load()).map(({ capability }) => capability),
        { strict: Boolean(values.strict) },
      )
      out(values.json ? JSON.stringify(report, null, 2) : formatReport(report))
      return report.errors.length ? 1 : 0
    }
    case "inspect": {
      const actor = values.actor ?? "agent"
      if (actor !== "agent" && actor !== "user") throw new TypeError("--actor must be agent or user.")
      const query = values.query ? { query: values.query } : {}
      const result = values.url
        ? await inspectUrl(values.url, { actor, ...query })
        : await inspect(
            (await load()).map(({ capability }) => capability),
            { actor, ...query, ...(values.principal ? { principal: JSON.parse(values.principal) } : {}) },
          )
      out(values.json ? JSON.stringify(result, null, 2) : formatInspect(result))
      return 0
    }
    default:
      out(HELP)
      return command ? 2 : 0
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  (error: unknown) => {
    console.error(`route-sdk: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 2
  },
)
