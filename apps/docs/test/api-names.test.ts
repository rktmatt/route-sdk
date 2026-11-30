import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"

const root = join(import.meta.dirname, "../../..")
const files = (dir: string, ext: RegExp): string[] =>
  readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => ext.test(file) && !file.includes("node_modules"))
    .map((file) => join(root, dir, file))

// Names from Nuxt, Vue, Vite and the data libraries the docs show next to Route SDK's.
const OTHERS = new Set([
  "defineConfig",
  "defineNuxtConfig",
  "defineProps",
  "createApp",
  "createRoot",
  "createSignal",
  "useQuery",
])

it("names only APIs the packages have", () => {
  const source = readdirSync(join(root, "packages"))
    // The route-sdk package is only a bin, with no source of its own.
    .filter((pkg) => existsSync(join(root, "packages", pkg, "src")))
    .flatMap((pkg) => files(`packages/${pkg}/src`, /\.(ts|tsx|svelte|vue)$/))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n")
  const docs = [
    ...files("apps/docs/content", /\.md$/),
    join(root, "README.md"),
    join(root, "skills/route-sdk/SKILL.md"),
  ]
  const missing = new Set<string>()
  for (const file of docs) {
    for (const [name] of readFileSync(file, "utf8").matchAll(/\b(?:create|define|use|revoke|run|with|to)[A-Z]\w+/g)) {
      if (!OTHERS.has(name) && !new RegExp(`\\b${name}\\b`).test(source)) missing.add(name)
    }
  }
  expect([...missing]).toEqual([])
})
