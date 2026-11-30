# 006 — Workflows and handoffs on the server

Status: accepted · Date: 2026-11-25 · Updated: 2026-11-30 (review 4.1, grants, engine changes) · Plan: [003 Step 6](./003-remaining-work-plan.md#step-6--workflows-and-handoffs-on-the-server)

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
- `defineWorkflow` refuses `secret` input fields: the input is stored to replay `run`. A step whose output is secret is refused too, since step results are stored.

## Resuming by replay

The engine replays the workflow, as Temporal and Inngest do:

- `run` is called again from the start each time the workflow resumes.
- Each step has an index, the order of its call. A step that already completed returns its recorded output and does not run again.
- So `run` must be deterministic given its step results. It must not branch on the clock or on random values outside a step. The docs say so.
- Step events carry idempotency keys `step:<n>:requested`, `step:<n>:completed`, `step:<n>:failed`, `step:<n>:handoff` and `step:<n>:handed-back`. A failed step replays its error, so a step whose error `run` caught never runs twice.
- Each step records its capability. If, after a deploy, the code calls a different capability at a step that already ran or waits, the workflow fails with `workflow_changed`, naming the step and both capabilities, rather than feed one step's output to another.
- A workflow an agent started under a grant stops with `grant_revoked` at its next resume if the grant was revoked meanwhile (008).
- After each completed step, the engine writes a checkpoint `{ results }`. Resuming reads `latest()`, then the events after its `seq`. This is the path 001 §8 describes.
- A suspended workflow costs nothing while it waits: its state is the event log.

## Handoffs create workflows

With a store, every handoff is recorded, whether or not a workflow was defined:

1. Agent `act` → `action.requested` (agent), then `handoff.opened` (actor `user`: the person now owns the step). The `202` gains `workflowId`.
2. The client keeps that `workflowId` for the capability. When the person's own call of that capability succeeds, the client sends it as `workflowId`. Apps need no code for this. The server accepts a `workflowId` only if it exists and belongs to the caller's user; any other gets `404 unknown_workflow`, the answer for one that doesn't exist. Otherwise a caller could write into someone else's history or answer their handoff (review 4.1).
3. The server finds the open handoff for that capability in that workflow. When the call succeeds, it appends `action.completed` (user) and `handoff.completed`. If the workflow is a defined one, the engine then resumes it in the same request.
4. If the person's call fails, the handoff stays open and they can retry.
5. Without a store, handoffs behave as before, with no `workflowId`.

## Who can read a workflow

`GET {base}/workflows/{id}/events?after=` streams the events over SSE: replay first, then live. Each one is projected for the caller's audience, which is the `route-actor` header, so an agent receives the agent projection.

- The workflow belongs to the user whose session started it.
- Events record that user as `actor.id` for user calls. For agent calls they record it as `actor.onBehalfOf`, and `actor.id` is the agent's grant (008).
- The stream requires that the caller's `userId` equals the owner. Another user, or no session, gets `404`, the answer for an unknown id, so knowing a workflow's id is never enough to read it. An agent's grant must cover the workflow's first capability.
- Before each new event, the server checks again that the caller may read it. If the session ended, or the agent's grant expired or was revoked, the stream sends `event: error` and closes (review 4.20).

## Limits

- A workflow resumes one run at a time, through a lock in the handler's memory, and across server instances through the store's `exclusive` when it has one (`store-sql`: a Postgres advisory lock that ends with its connection, so a crashed holder frees it). A store without it locks within one instance only: two resumes on two instances can both run the next step (review 7.2).
- `wf.handoff` sends no draft: the form opens empty. A server-side draft minus its secret fields can come later.
- Resuming runs inside the request of the person who completed the handoff. If it takes long, that request takes long too. Background execution is out of scope for the POC.
