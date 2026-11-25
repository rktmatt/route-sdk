import { defineConfig } from "tsdown"

export default defineConfig([
  {
    entry: ["src/index.ts"],
    format: "esm",
    platform: "neutral",
    dts: true,
    publint: true,
    // The provider uses hooks: it must be a client component.
    outputOptions: { banner: '"use client";' },
  },
  {
    entry: ["src/server.ts"],
    format: "esm",
    platform: "neutral",
    dts: true,
    clean: false,
  },
])
