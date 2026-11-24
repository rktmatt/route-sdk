<script setup lang="ts">
import type { RouteEvent } from "@route-sdk/client"
import { useRouteAgent } from "@route-sdk/vue"
import { Button } from "@ui-sdk/vue/button"
import { onMounted, onUnmounted, ref } from "vue"

// Demo only: plays the part of an in-page agent through the same bridge a real one gets on window.routeSdk.
const agent = useRouteAgent()
const log = ref<{ id: number; text: string }[]>([])
let id = 0
const write = (text: string) => log.value.unshift({ id: ++id, text })

let stop: (() => void) | undefined
onMounted(() => {
  stop = agent.onEvent((event: RouteEvent) => write(`event ${JSON.stringify(event)}`))
})
onUnmounted(() => stop?.())

async function changePassword() {
  const [match] = await agent.discover("password")
  if (!match) return write("discover: nothing found")
  write(`discover: ${match.id} (${match.mode})`)
  const result = await agent.act({ capability: match.id })
  write(`act: ${result.status}`)
  if (result.opened) write(`opened ${result.opened.surface.id}: ${result.opened.components.map((c) => c.label).join(", ")}`)
}

async function tryToFill() {
  const result = await agent.act({ steps: [{ ref: "New password", action: "setValue", args: ["agent-chosen-password"] }] })
  write(`fill New password: ok=${result.ok}, value=${JSON.stringify(result.values)}`)
}

async function tryToSubmit() {
  const result = await agent.act({ steps: [{ ref: "Change password", action: "press" }] })
  write(`press Change password: ok=${result.ok}${result.error ? ` (${result.error.message})` : ""}`)
}
</script>

<template>
  <aside data-agent-hidden class="fixed right-4 bottom-4 w-96 rounded-lg border border-default bg-elevated p-4 text-sm shadow-lg">
    <h2 class="mb-3 font-semibold">Agent console (demo)</h2>
    <div class="flex flex-wrap gap-2">
      <Button class="rounded bg-primary px-2 py-1 text-inverted" @click="changePassword">Agent: change my password</Button>
      <Button class="rounded border border-default px-2 py-1" @click="tryToFill">Agent: fill new password</Button>
      <Button class="rounded border border-default px-2 py-1" @click="tryToSubmit">Agent: submit form</Button>
    </div>
    <ol class="mt-3 max-h-60 space-y-1 overflow-auto font-mono text-xs">
      <li v-for="entry in log" :key="entry.id" class="break-all">{{ entry.text }}</li>
    </ol>
  </aside>
</template>
