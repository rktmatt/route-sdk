<script lang="ts">
  import type { RouteRuntime } from "@route-sdk/client"
  import { setRouteSdk } from "../src/index.ts"
  import Live from "./Live.svelte"

  let { runtime }: { runtime: RouteRuntime } = $props()
  setRouteSdk({ runtime })
</script>

<Live />
