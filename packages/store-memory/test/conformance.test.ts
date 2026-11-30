import {
  runGrantStoreConformance,
  runIdempotencyStoreConformance,
  runStoreConformance,
} from "@route-sdk/store-conformance"
import { createMemoryGrantStore, createMemoryIdempotencyStore, createMemoryStore } from "../src/index.ts"

runStoreConformance("store-memory", { create: () => createMemoryStore() })
runGrantStoreConformance("store-memory", { create: () => createMemoryGrantStore() })
runIdempotencyStoreConformance("store-memory", { create: () => createMemoryIdempotencyStore() })
