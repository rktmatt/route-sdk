# 011 — MCP adapter

Status: done · Date: 2026-11-26 · Updated: 2026-11-30 (review 9.1–9.2, 9.5) · Plan: [003 Step 14](./003-remaining-work-plan.md#step-14--integrations)

001 §5 says an out-of-page agent reaches capabilities over same-origin HTTP with a delegation grant. 008 bound grants to the browser session, which an out-of-page agent doesn't have. This step adds an MCP server for such agents (Claude Desktop, Claude Code, Cursor) and the grant binding they need.

## What stays the same

- One MCP tool per capability the grant covers, named by the id with `.` as `_` (review 9.2), with the manifest's description, JSON Schema and annotations, as WebMCP gets (002).
- Every call runs `authorize` as the agent: grant ∩ the user's permissions. Agent-reachable only; system-owned never.
- Secret fields are never accepted from the agent. Calls are recorded as `actor: { kind: "agent", id: <grant id>, onBehalfOf }`.
- Closed by default: no MCP endpoint unless the app turns it on.

## Questions

1. **Transport.** The official `@modelcontextprotocol/sdk` with its Web-standard Streamable HTTP transport, or a small stateless JSON-RPC handler (`initialize`, `tools/list`, `tools/call`, JSON responses only)?
2. **How the agent gets a grant.** The person creates one in the app ("Connect an agent": scopes, expiry) and pastes the token shown once into the MCP client as a bearer token; or the MCP spec's OAuth 2.1 flow, with the app as authorization server.
3. **Binding.** A pasted grant can't be bound to a session. It is bound to the user instead (`binding: "user"`), ends on revoke, expiry, or when the app says the user is gone. The app turns a grant into a principal with `grants.principal(grant)`, since its `context` reads a cookie.
4. **Handoffs.** A user-owned or `confirm` action can't open a surface outside the browser. Return the handoff with an absolute link to the surface and the `workflowId`, plus a `route_resume` tool to read its state; or refuse such actions over MCP.

## Decision

The maintainer chose the recommended option for each question.

| Question | Decision |
| --- | --- |
| Transport | The official SDK's Web-standard Streamable HTTP transport, in a new `@route-sdk/mcp` package. |
| Getting a grant | The person creates one in the app; the token is shown once and pasted into the MCP client as a bearer token. OAuth later. |
| Binding | `binding: "user"`. Ends on revoke or expiry, or when `grants.principal(grant)` returns null. |
| Handoffs | The handoff with an absolute link and the `workflowId`, plus a `route_resume` tool. |

## Review updates (2026-11-30)

- **9.1 Handoff links continue the workflow.** The link alone named a page, so the person's call there started afresh and the agent's workflow waited forever. The link now carries `?route-workflow=<id>` (core `WORKFLOW_PARAM`). On load the client reads that workflow as the person, through the user stream, which the server refuses for anyone else's; it ties each waiting handoff's capability to the workflow, emits `handoff.requested`, opens the first one's surface once the page has loaded, and removes the parameter.
- **9.2 Tool names** are the id with `.` as `_`.
- **9.5 Agent names.** The person types the name when creating a user-bound grant: it is their label, not the agent's claim. No server hook verifies names: nothing in a request says which agent sent it. If agents come to sign requests (Web Bot Auth), that is a new design.

