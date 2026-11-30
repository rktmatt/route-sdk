#!/usr/bin/env node
// `npx route-sdk` runs this package: it runs @route-sdk/cli's command.
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"

const root = dirname(createRequire(import.meta.url).resolve("@route-sdk/cli/package.json"))
await import(pathToFileURL(join(root, "dist/cli.js")).href)
