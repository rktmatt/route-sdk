<script lang="ts">
  import type { Snippet } from "svelte"
  import { getHandoffs } from "./handoffs.svelte.ts"

  // A capability surface: the element `open()` waits for, and where a handoff gets the user's attention.
  let { id, capability, children }: { id: string; capability: string; children: Snippet } = $props()
  const handoffs = getHandoffs()
  const reason = $derived(handoffs.get(capability))
</script>

<section data-surface={id} class={reason ? "surface handoff" : "surface"}>
  {#if reason}
    <p role="status" class="handoff-note">
      <strong>Your turn.</strong>
      {reason === "confirm"
        ? "The agent prepared this for you. Check the values, then save."
        : "Only you can do this. The agent opened it and handed it to you."}
      <button type="button" onclick={() => handoffs.delete(capability)}>Dismiss</button>
    </p>
  {/if}
  {@render children()}
</section>
