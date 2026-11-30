import type { ExecutionEvent, ProjectedEvent } from "@route-sdk/core"
import { readAll, simulateUser, type RouteHarness, type TestResponse } from "./harness.ts"

export interface ReplayOptions {
  /**
   * Values for the secret fields the recording left out, by capability: `{ "account.change-password": { next: "…" } }`.
   * Replay throws when a call needs one that isn't given.
   */
  secrets?: Record<string, Record<string, unknown>>
}

/** One difference between the recording and the replay. */
export interface ReplayDifference {
  /** Position among the compared events, from 0. */
  index: number
  recorded?: ComparedEvent
  replayed?: ComparedEvent
}

/** What replay compares of each event: what happened, not when or under which id. */
export interface ComparedEvent {
  type: ProjectedEvent["type"]
  capability?: string
  actor: ProjectedEvent["actor"]["kind"]
  data?: ProjectedEvent["data"]
}

export interface ReplayResult {
  /** The replay's own workflow: the server names it, so it differs from the recording's. */
  workflowId: string
  /** The replay's events, read as `system`. */
  events: ProjectedEvent[]
  /** Each call made, with its response. */
  calls: { actor: "agent" | "user"; capability: string; response: TestResponse }[]
  /** Empty when the replay recorded the same history. */
  differences: ReplayDifference[]
}

const compared = (event: ProjectedEvent | ExecutionEvent): ComparedEvent => ({
  type: event.type,
  ...(event.capability ? { capability: event.capability } : {}),
  actor: event.actor.kind,
  ...(event.data ? { data: event.data } : {}),
})

const same = (a: ComparedEvent | undefined, b: ComparedEvent | undefined) => JSON.stringify(a) === JSON.stringify(b)

/** A call someone made from outside the workflow: it started it, or answered a handoff. Steps aren't calls. */
function isCall(event: ProjectedEvent | ExecutionEvent): boolean {
  if (event.type === "workflow.started") return true
  return event.type === "action.requested" && !event.idempotencyKey?.startsWith("step:")
}

/**
 * Run a recorded workflow again, against the current code, from its events (read as `system`, or straight from a
 * store export). Each call the agent or the person made is made again, in order, under the same workflow id; the
 * steps a workflow takes itself follow from them. Then the two histories are compared, without ids and times.
 *
 * Secret input was never recorded: pass it in `secrets`. The person's calls go through `simulateUser`.
 */
export async function replay(
  harness: RouteHarness,
  recorded: readonly (ProjectedEvent | ExecutionEvent)[],
  options: ReplayOptions = {},
): Promise<ReplayResult> {
  const ordered = [...recorded].toSorted((a, b) => a.seq - b.seq)
  const workflowId = ordered[0]?.workflowId
  if (!workflowId) throw new TypeError("replay needs the recorded events of one workflow.")
  if (ordered.some((event) => event.workflowId !== workflowId)) {
    throw new TypeError("replay takes the events of a single workflow.")
  }

  const calls: ReplayResult["calls"] = []
  // The server names workflows: the first call starts one, and the others continue it.
  let replayedId: string | undefined
  for (const event of ordered.filter(isCall)) {
    const capability = event.capability
    if (!capability) continue
    const actor = event.actor.kind
    if (actor === "system") continue
    const secret = options.secrets?.[capability] ?? {}
    const missing = (event.redacted ?? []).filter((field) => !(field in secret))
    if (missing.length) {
      throw new Error(
        `Event #${event.seq} called "${capability}" with secret fields that weren't recorded (${missing.join(", ")}). ` +
          `Pass them in options.secrets["${capability}"].`,
      )
    }
    const input = { ...event.data?.input, ...secret }
    const call = { capability, input, ...(replayedId ? { workflowId: replayedId } : {}) }
    const response = actor === "agent" ? await harness.agent.act(call) : await simulateUser(harness).act(call)
    replayedId ??= response.workflowId
    calls.push({ actor, capability, response })
  }

  const events = replayedId ? await readAll(harness.store.store, replayedId, "system") : []
  const before = ordered.map(compared)
  const after = events.map(compared)
  const differences: ReplayDifference[] = []
  for (let index = 0; index < Math.max(before.length, after.length); index++) {
    const [was, now] = [before[index], after[index]]
    if (!same(was, now))
      differences.push({ index, ...(was ? { recorded: was } : {}), ...(now ? { replayed: now } : {}) })
  }
  return { workflowId: replayedId ?? workflowId, events, calls, differences }
}
