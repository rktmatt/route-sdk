import { runStoreConformance } from "@route-sdk/store-conformance"
import { createMemoryStore } from "../src/index.ts"

runStoreConformance("store-memory", { create: () => createMemoryStore() })
