<script lang="ts">
  import { useCapability, useHandoffDraft, useSurface } from "../src/index.ts"

  let { onDraft }: { onDraft: (draft: Record<string, unknown>) => void } = $props()
  let open = $state(false)
  const save = useCapability("account.change-password")
  useSurface("security.password", { embedded: () => (open = true) })
  useHandoffDraft("account.change-password", (draft) => onDraft(draft))
</script>

{#if open}
  <section data-surface="security.password">form</section>
{/if}
<p data-testid="status">{save.pending ? "pending" : (save.result?.status ?? "idle")}</p>
<button onclick={() => save.run({ newPassword: "x" })}>save</button>
