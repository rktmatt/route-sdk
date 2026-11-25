import { createRouteSdk, useCapability } from "@route-sdk/vue"
import { flushPromises, mount } from "@vue/test-utils"
import { afterEach, expect, test, vi } from "vitest"
import { computed, defineComponent, h, ref } from "vue"

const encoder = new TextEncoder()
let streams: ReadableStreamDefaultController<Uint8Array>[] = []
let wrapper: ReturnType<typeof mount> | undefined

afterEach(() => {
  wrapper?.unmount()
  streams = []
})

const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
  const body = new ReadableStream<Uint8Array>({ start: (controller) => void streams.push(controller) })
  init?.signal?.addEventListener("abort", () => streams.at(-1)?.error(new DOMException("aborted", "AbortError")))
  return new Response(body, { headers: { "content-type": "text/event-stream" } })
})

const push = (output: unknown) =>
  streams.at(-1)!.enqueue(encoder.encode(`event: result\ndata: ${JSON.stringify({ status: "ok", output })}\n\n`))

const field = ref("name")
const Greeting = defineComponent(() => {
  const { result } = useCapability("account.profile", "query", { live: true, input: () => ({ field: field.value }) })
  const name = computed(() => (result.value?.status === "ok" ? (result.value.output as { name: string }).name : ""))
  return () => h("h1", `Welcome back, ${name.value}`)
})

test("a live query keeps the page current", async () => {
  wrapper = mount(Greeting, { global: { plugins: [createRouteSdk({ fetch })] } })
  await flushPromises()

  push({ name: "Demo User" })
  await flushPromises()
  expect(wrapper.text()).toBe("Welcome back, Demo User")

  push({ name: "Ada" })
  await flushPromises()
  expect(wrapper.text()).toBe("Welcome back, Ada")
  expect(new Headers(fetch.mock.calls[0]![1]!.headers).get("route-actor")).toBe("user")
})

test("a new input restarts the subscription, and unmounting ends it", async () => {
  fetch.mockClear()
  wrapper = mount(Greeting, { global: { plugins: [createRouteSdk({ fetch })] } })
  await flushPromises()
  const first = fetch.mock.calls[0]![1]!.signal!

  field.value = "nickname"
  await flushPromises()

  expect(first.aborted).toBe(true)
  expect(String(fetch.mock.calls[1]![0])).toContain(encodeURIComponent('"nickname"'))

  wrapper.unmount()
  wrapper = undefined
  expect(fetch.mock.calls[1]![1]!.signal!.aborted).toBe(true)
})
