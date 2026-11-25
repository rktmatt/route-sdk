<script lang="ts">
  import type { RouteRuntime } from "@route-sdk/client"
  import { setRouteSdk } from "../src/index.ts"
  import Surface from "./Surface.svelte"

  let { runtime, onDraft }: { runtime: RouteRuntime; onDraft: (draft: Record<string, unknown>) => void } = $props()
  setRouteSdk({ runtime })
</script>

<Surface {onDraft} />
