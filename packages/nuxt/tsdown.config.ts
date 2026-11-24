import { defineConfig } from "tsdown"

export default defineConfig({
  entry: ["src/index.ts", "src/runtime/plugin.ts"],
  format: "esm",
  platform: "node",
  fixedExtension: false,
  dts: true,
  publint: true,
})
