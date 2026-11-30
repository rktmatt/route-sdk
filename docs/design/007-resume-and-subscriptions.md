# 007 — `resume()`, workflow subscriptions and multi-tab

Status: accepted · Date: 2026-11-25 · Updated: 2026-11-30 (review 5.4, 5.10) · Plan: [003 Step 7](./003-remaining-work-plan.md#step-7--resume-and-client-subscriptions)

## Decision gate: which tab opens a surface?

> Which tab receives `open()` when a workflow is shared?

**The tab that last had focus, chosen through a `BroadcastChannel` election.** The maintainer chose this option, which 003 recommended.

- Each runtime joins the channel `route-sdk` with a random tab id.
- On `focus`, and when its page becomes visible, a tab broadcasts `{ type: "focus", tab, at }`. Every tab keeps the latest one it has heard. A tab that has focus when it starts claims focus.
- When a workflow event asks for a surface to open, only the tab that last had focus opens it. That event is a `handoff.opened` that this tab didn't cause itself, for example the next step of a resumed workflow.
- The tab whose own `act` caused the handoff always opens it. The agent is working in that tab.
- Tabs also broadcast `{ type: "follow", workflowId }`, so a workflow learned in one tab is followed in all of them. Then the person can finish the handoff in whichever tab they are looking at.
- Without `BroadcastChannel`, which is old browsers and some workers, each tab acts alone and opens surfaces as if it had focus.

## `resume()`

001 §8 says `resume` means "latest checkpoint plus replay". The server's checkpoint holds the **system** state: step outputs and the workflow's input, in full. It can't go to the browser. The client therefore resumes from the **projected** events:

- `agent.resume({ workflowId })` opens `GET /_route/workflows/{id}/events` as the agent. It resolves once the server says the past events have been sent. A new `event: ready` with `{ seq }` marks that point.
- The server reads the past events, sends them, sends `ready`, then subscribes from the last `seq` it read. Events appended in between are replayed by `subscribe`, so none are lost or repeated, whatever store is used.
- The handle holds `state`, folded from the agent projection:
  - `status`: `waiting` when a handoff is open, `running`, `completed` or `failed`;
  - `waitingOn`: the open handoffs;
  - `output` and `error`;
  - `seq`.
  
  It also has `changed()`, which resolves on the next event, an async iterator over new events, and `close()`.
- A workflow that only records a handoff has no `workflow.started`. It is `completed` once its handoff closes, and its output is that of the person's call.
- This works after a reload or on another device: it needs only the workflow id and the owner's session.
- When the connection drops, the handle reconnects from its last `seq` (`after=`), 1 s doubling up to 30 s, so it misses nothing. It ends for good on `event: error`, such as a revoked grant, or when reopening is refused; `closed` turns true and `error` says why (review 5.10).

## The bridge follows workflows

- The runtime follows every workflow it learns about: from its own handoffs, from `resume()`, and from other tabs. It uses the same stream, as the agent.
- From live events, after `ready`, it emits:
  - `action.completed`, with the agent projection of the output, and now with `workflowId`;
  - the new `handoff.completed`, with `workflowId`;
  - `handoff.opened` once it opens a surface.
- A call that closes a handoff no longer emits a page-local `action.completed`, because the stream delivers it, projected. This replaces what 001 §5 calls a preview, and every tab and device gets the same events.
- Every tab records the workflow id of an open handoff, so the person's submit in any tab closes it.
- Once a workflow's stream ends for good, the page reports that workflow's calls itself again, instead of waiting for a stream that is gone (review 5.10).
- When a handoff's surface leaves the page before the person's call succeeds (closed, an outside click, navigation), the page emits `handoff.dismissed`. The handoff stays open on the server (review 5.4).
- In the example app, the activity card and the "Your turn" banner clear on `handoff.completed`, wherever the person finished.
