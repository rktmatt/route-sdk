import { defineConfig } from "tsdown"

export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  platform: "neutral",
  dts: true,
  publint: true,
  // Hooks and context only work in client components.
  outputOptions: { banner: '"use client";' },
})
