import { readdirSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { build } from "rolldown"

const capabilitiesDir = fileURLToPath(new URL("../../../examples/nuxt-account/server/capabilities/", import.meta.url))
const VIRTUAL = "virtual:demo-capabilities"

/**
 * Bundles the demo's service worker into `outDir/demo-worker.js`, with every capability file of the example, as
 * the Nuxt module collects them on a server.
 */
export async function buildDemoWorker(outDir: string): Promise<void> {
  const files = readdirSync(capabilitiesDir).filter((file) => /\.(ts|js|mjs)$/.test(file))
  await build({
    input: fileURLToPath(new URL("./demo-worker.ts", import.meta.url)),
    platform: "browser",
    transform: { define: { "process.env.NODE_ENV": JSON.stringify("production") } },
    output: { file: `${outDir}/demo-worker.js`, format: "iife", minify: true },
    logLevel: "warn",
    plugins: [
      {
        name: "demo-capabilities",
        resolveId: (id) => (id === VIRTUAL ? `\0${VIRTUAL}` : null),
        load: (id) =>
          id === `\0${VIRTUAL}`
            ? [
                ...files.map((file, i) => `import c${i} from ${JSON.stringify(capabilitiesDir + file)}`),
                `export const capabilities = [${files.map((_, i) => `c${i}`).join(", ")}]`,
              ].join("\n")
            : null,
      },
    ],
  })
}
