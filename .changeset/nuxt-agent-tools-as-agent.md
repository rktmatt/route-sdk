---
"@route-sdk/client": patch
"@route-sdk/nuxt": patch
---

With Nuxt's experimental WebMCP on, a capability that one of Nuxt's agent tools calls without a source now runs as the agent, with the agent's grant and handoffs. Before, it ran as the person, so a tool wrapping a `confirm` action could complete it. New `runtime.agentScope()` for other integrations that run app code for an agent.
