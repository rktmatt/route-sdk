import { routeSdk } from "@/lib/route-sdk"

// `%5F` is `_`: Next treats folders that start with `_` as private, so this serves /_route/*.
export const { GET, POST, DELETE } = routeSdk
