<script setup lang="ts">
import type { ActResponse } from "@route-sdk/client"
import { ref } from "vue"

// Plays the part of an in-page agent, through the same window.routeSdk bridge a real one would use.
const agent = useRouteAgent()
const { entries, clear } = useAgentActivity()

interface Turn {
  id: number
  /** Missing when the agent speaks on its own, like after a workflow it follows moves on. */
  prompt?: string
  reply?: string
  tone?: "ok" | "handoff" | "refused" | "error"
}

const transcript = useState<Turn[]>("demo-transcript", () => [])
const busy = ref(false)
const collapsed = useState("demo-panel-collapsed", () => false)
let nextId = 0

const output = <T>(result: ActResponse) => (result.status === "ok" ? (result.output as T) : undefined)
const failure = (result: ActResponse) =>
  result.status === "error" ? result.error.message : `Unexpected ${result.status}.`

const scenarios: { prompt: string; search: string; run: () => Promise<Pick<Turn, "reply" | "tone">> }[] = [
  {
    prompt: "What's my email?",
    search: "profile",
    async run() {
      const result = await agent.query({ capability: "account.profile" })
      const profile = output<{ email: string }>(result)
      return profile
        ? { reply: `Your email is ${profile.email}. I read it without opening a page.`, tone: "ok" }
        : { reply: failure(result), tone: "error" }
    },
  },
  {
    prompt: "Rename me to Ada",
    search: "display name",
    async run() {
      const result = await agent.act({ capability: "account.update-profile", input: { name: "Ada" } })
      const profile = output<{ name: string }>(result)
      return profile
        ? { reply: `Done, you're now ${profile.name}. One call, no navigation.`, tone: "ok" }
        : { reply: failure(result), tone: "error" }
    },
  },
  {
    prompt: "Turn off security alerts and send me a daily digest",
    search: "notifications",
    async run() {
      const result = await agent.act({
        capability: "account.update-notifications",
        input: { securityAlerts: false, digest: "daily" },
      })
      if (result.status !== "handoff") return { reply: failure(result), tone: "error" }
      return {
        reply:
          "I opened your notification settings and filled them in. This one needs your approval: check the values and press Save preferences.",
        tone: "handoff",
      }
    },
  },
  {
    prompt: "Change my password",
    search: "password",
    async run() {
      const result = await agent.act({ capability: "account.change-password" })
      if (result.status !== "handoff") return { reply: failure(result), tone: "error" }
      return {
        reply: "Only you can change your password. I opened the form for you; I can't read or fill it.",
        tone: "handoff",
      }
    },
  },
  {
    prompt: "I think my password leaked",
    search: "recover",
    async run() {
      const result = await agent.act({ capability: "account.recover" })
      if (result.status !== "handoff" || !result.workflowId) return { reply: failure(result), tone: "error" }
      void followUp(result.workflowId)
      return {
        reply:
          "Let's secure your account. I opened the password form: only you can fill it. I'll pick up when you're done.",
        tone: "handoff",
      }
    },
  },
  {
    prompt: "Set my new password to correct-horse-42",
    search: "password",
    async run() {
      await agent.open("account.change-password")
      const result = await agent.act({
        steps: [{ ref: "New password", action: "setValue", args: ["correct-horse-42"] }],
      })
      return result.ignored.length || !result.ok
        ? { reply: "The page refused: password fields are yours alone. Nothing was typed.", tone: "refused" }
        : { reply: "That shouldn't have worked.", tone: "error" }
    },
  },
]

/** Waits for a workflow the agent started to finish, then says what happened and what it would do next. */
async function followUp(workflowId: string) {
  let turn: Turn
  try {
    // resume() works from the workflow id alone: after a reload, or on another device.
    const workflow = await agent.resume({ workflowId })
    try {
      while (!workflow.closed && (workflow.state.status === "waiting" || workflow.state.status === "running")) {
        await workflow.changed()
      }
    } finally {
      workflow.close()
    }
    const { status, error } = workflow.state
    if (status === "completed") {
      const { sessionsRevoked } = workflow.state.output as { sessionsRevoked: number }
      const [next] = await agent.discover("notifications")
      turn = {
        id: ++nextId,
        reply: `Your password is changed, and ${sessionsRevoked} other sessions were signed out. Next, I'd keep security alerts on (${next?.id ?? "notifications"}), so you hear about new sign-ins.`,
        tone: "ok",
      }
    } else {
      turn = { id: ++nextId, reply: error?.message ?? `The workflow stopped (${status}).`, tone: "error" }
    }
  } catch (cause) {
    turn = { id: ++nextId, reply: cause instanceof Error ? cause.message : String(cause), tone: "error" }
  }
  transcript.value = [...transcript.value, turn]
}

async function play(scenario: (typeof scenarios)[number]) {
  if (busy.value) return
  busy.value = true
  const turn: Turn = { id: ++nextId, prompt: scenario.prompt }
  transcript.value.push(turn)
  try {
    await agent.discover(scenario.search)
    Object.assign(turn, await scenario.run())
  } catch (error) {
    Object.assign(turn, { reply: error instanceof Error ? error.message : String(error), tone: "error" })
  } finally {
    transcript.value = [...transcript.value]
    busy.value = false
  }
}

function reset() {
  transcript.value = []
  clear()
}

const tone = {
  ok: "border-success/40 bg-success/10",
  handoff: "border-warning/40 bg-warning/10",
  refused: "border-info/40 bg-info/10",
  error: "border-error/40 bg-error/10",
}
const kind: Record<string, string> = {
  call: "text-sky-600 dark:text-sky-400",
  ui: "text-violet-600 dark:text-violet-400",
  handoff: "text-amber-600 dark:text-amber-400",
  done: "text-emerald-600 dark:text-emerald-400",
  failed: "text-red-600 dark:text-red-400",
}
</script>

<template>
  <aside
    data-agent-hidden
    aria-label="Agent simulator"
    :class="collapsed ? 'h-auto lg:bottom-auto' : 'h-[45vh] lg:h-auto'"
    class="fixed inset-x-0 bottom-0 z-30 flex flex-col border-t border-default bg-default shadow-xl lg:inset-x-auto lg:top-[calc(var(--ui-header-height)+1rem)] lg:right-4 lg:bottom-4 lg:w-[26rem] lg:rounded-xl lg:border"
  >
    <header class="flex items-center gap-2 border-b border-default px-4 py-3">
      <UIcon name="i-lucide-bot" class="size-5 text-primary" />
      <h2 class="font-semibold">Play the agent</h2>
      <UButton class="ml-auto" size="xs" color="neutral" variant="ghost" label="Reset" @click="reset" />
      <UButton
        size="xs"
        color="neutral"
        variant="ghost"
        :icon="collapsed ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
        :aria-label="collapsed ? 'Show the agent panel' : 'Hide the agent panel'"
        :aria-expanded="!collapsed"
        @click="collapsed = !collapsed"
      />
    </header>
    <template v-if="!collapsed">
      <div class="flex flex-wrap gap-1.5 border-b border-default px-4 py-3">
        <UButton
          v-for="scenario in scenarios"
          :key="scenario.prompt"
          :label="scenario.prompt"
          :disabled="busy"
          size="xs"
          color="neutral"
          variant="outline"
          @click="play(scenario)"
        />
      </div>

      <ol class="min-h-0 flex-1 space-y-3 overflow-auto px-4 py-3 text-sm">
        <li v-if="!transcript.length" class="text-muted">
          Pick a request. The simulated agent works only through <code>window.routeSdk</code>, like a real in-page
          agent. You approve it once per capability, for the time you choose: an app can ask for wider scopes or
          replace the dialog.
        </li>
        <li v-for="turn in transcript" :key="turn.id" class="space-y-1.5">
          <p v-if="turn.prompt" class="ml-auto w-fit max-w-[85%] rounded-lg bg-primary px-3 py-1.5 text-inverted">
            {{ turn.prompt }}
          </p>
          <p v-if="!turn.reply" class="text-muted">Working…</p>
          <p v-else class="max-w-[90%] rounded-lg border px-3 py-1.5" :class="tone[turn.tone ?? 'ok']">
            {{ turn.reply }}
          </p>
        </li>
      </ol>

      <details class="border-t border-default px-4 py-2 text-xs" open>
        <summary class="cursor-pointer font-medium text-muted">Calls through the bridge ({{ entries.length }})</summary>
        <ol class="mt-2 max-h-36 space-y-0.5 overflow-auto font-mono">
          <li v-for="entry in entries" :key="entry.id" class="flex gap-2">
            <span class="w-14 shrink-0 font-semibold" :class="kind[entry.kind]">{{ entry.kind }}</span>
            <span class="min-w-0 break-words"
              >{{ entry.text }}<span v-if="entry.detail" class="text-muted"> · {{ entry.detail }}</span></span
            >
          </li>
        </ol>
      </details>
    </template>
  </aside>
</template>
