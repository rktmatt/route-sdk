import type { NextConfig } from "next"

const config: NextConfig = {
  // The shared example package ships TypeScript source.
  transpilePackages: ["@route-sdk-examples/account"],
}

export default config
