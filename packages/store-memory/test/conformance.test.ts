import { runGrantStoreConformance, runStoreConformance } from "@route-sdk/store-conformance"
import { createMemoryGrantStore, createMemoryStore } from "../src/index.ts"

runStoreConformance("store-memory", { create: () => createMemoryStore() })
runGrantStoreConformance("store-memory", { create: () => createMemoryGrantStore() })
