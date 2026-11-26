<script lang="ts">
  import { useCapability } from "../src/index.ts"

  let field = $state("name")
  const profile = useCapability("account.profile", "query", { live: true, input: () => ({ field }) })
</script>

<p data-testid="live">{profile.pending ? "pending" : JSON.stringify(profile.result?.status === "ok" ? profile.result.output : null)}</p>
<button data-testid="switch" onclick={() => (field = "email")}>switch</button>
