import { defineConfig } from "tsdown"

export default defineConfig({
  entry: ["src/index.ts", "src/runtime/plugin.ts", "src/runtime/server/handler.ts"],
  deps: { neverBundle: [/^#route-sdk\//] },
  format: "esm",
  platform: "node",
  fixedExtension: false,
  dts: true,
  publint: true,
})
