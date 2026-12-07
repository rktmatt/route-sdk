import { defineConfig } from "tsdown"

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/runtime/plugin.ts",
    "src/runtime/agent-tools.ts",
    "src/runtime/server/handler.ts",
    "src/runtime/server/inspector.ts",
    "src/runtime/server/context.ts",
  ],
  deps: { neverBundle: [/^#route-sdk\//, "#imports"] },
  format: "esm",
  platform: "node",
  fixedExtension: false,
  dts: true,
  publint: true,
})
