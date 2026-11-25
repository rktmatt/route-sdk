# 006 — Workflows and handoffs on the server

Status: accepted · Date: 2026-11-25 · Plan: [003 Step 6](./003-remaining-work-plan.md#step-6--workflows-and-handoffs-on-the-server)

003 left no decision gate for this step. These are the choices made while building it.

## A workflow is an action

`defineWorkflow()` returns an `Action` that has a `workflow` field. It is called through `POST /act` like any other action, and listed in the manifest with `workflow: true`. Discovery, permission, ownership, WebMCP and the client need no third capability kind.

```ts
export default defineWorkflow({
  id: "account.secure",
  description: "Secure the account after a leak: change the password, then turn on security alerts.",
  input: z.object({}),
  owner: "shared",
  permission: ({ principal }) => principal.authenticated,
  async run(_input, wf) {
    const { sessionsRevoked } = await wf.handoff(changePassword) // waits for the person
    await wf.act(updateNotifications, { securityAlerts: true, productUpdates: false, digest: "weekly" })
    return { sessionsRevoked }
  },
})
```

- `wf.query(capability, input)` and `wf.act(capability, input)` run a step as the workflow's actor, with the same `authorize` and validation as `/act`.
  - An error result throws `WorkflowStepError`.
  - A step that ownership hands off (for example, an agent's workflow reaching a user-owned action) suspends the workflow, as `wf.handoff` does.
- `wf.handoff(capability)` always gives the step to the person and suspends until their own call succeeds. It exists only on `wf`, so it can only be called inside a workflow.
- The server needs a `store` to run workflows. `createRouteHandler` throws if it has a workflow but no store.

## Resuming by replay

The engine replays the workflow, as Temporal and Inngest do:

- `run` is called again from the start each time the workflow resumes.
- Each step has an index, the order of its call. A step that already completed returns its recorded output and does not run again.
- So `run` must be deterministic given its step results. It must not branch on the clock or on random values outside a step. The docs say so.
- Step events carry idempotency keys `step:<n>:requested`, `step:<n>:completed`, `step:<n>:handoff` and `step:<n>:handed-back`.
- After each completed step, the engine writes a checkpoint `{ results }`. Resuming reads `latest()`, then the events after its `seq`. This is the path 001 §8 describes.
- A suspended workflow costs nothing while it waits: its state is the event log.

## Handoffs create workflows

With a store, every handoff is recorded, whether or not a workflow was defined:

1. Agent `act` → `action.requested` (agent), then `handoff.opened` (actor `user`: the person now owns the step). The `202` gains `workflowId`.
2. The client keeps that `workflowId` for the capability. When the person's own call of that capability succeeds, the client sends it as `workflowId`. Apps need no code for this.
3. The server finds the open handoff for that capability in that workflow. When the call succeeds, it appends `action.completed` (user) and `handoff.completed`. If the workflow is a defined one, the engine then resumes it in the same request.
4. If the person's call fails, the handoff stays open and they can retry.
5. Without a store, handoffs behave as before, with no `workflowId`.

## Who can read a workflow

`GET {base}/workflows/{id}/events?after=` streams the events over SSE: replay first, then live. Each one is projected for the caller's audience, which is the `route-actor` header, so an agent receives the agent projection.

- The workflow belongs to the user whose session started it.
- Events record that user as `actor.id` for user calls. For agent calls they record it as the new `actor.onBehalfOf`, because an agent has no identity of its own until grants exist (Step 9).
- The stream requires that the caller's `userId` equals the owner. Anonymous workflows can't be streamed, so knowing a workflow's id is never enough to read it.

## Limits

- Two resumes running at the same time could run a step twice. Idempotency keys keep the log consistent, but not the step's side effect. A per-workflow lock belongs to `store-sql` (Step 8).
- `wf.handoff` sends no draft: the form opens empty. A server-side draft minus its secret fields can come later.
- Resuming runs inside the request of the person who completed the handoff. If it takes long, that request takes long too. Background execution is out of scope for the POC.
