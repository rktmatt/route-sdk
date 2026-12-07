# @route-sdk/client

## 0.1.3

### Patch Changes

- 7c072ea: With Nuxt's experimental WebMCP on, a capability that one of Nuxt's agent tools calls without a source now runs as the agent, with the agent's grant and handoffs. Before, it ran as the person, so a tool wrapping a `confirm` action could complete it. New `runtime.agentScope()` for other integrations that run app code for an agent.
- @route-sdk/core@0.1.3

## 0.1.2

### Patch Changes

- ecbf443: Tested against UI SDK 0.1.0-beta.24, which is now the minimum for the `@ui-sdk/*` peer dependencies.
- @route-sdk/core@0.1.2

## 0.1.1

### Patch Changes

- fc524db: With delegation grants on, the manifest says so (`grants: { defaultTtlMs, maxTtlMs }`), and the client asks the person for a grant before an agent's first call to a capability, instead of after a refused request that left a 401 or 403 in the console. `@route-sdk/web` now needs `@ui-sdk/web` 0.1.0-beta.17 or later.
- Updated dependencies [fc524db]
  - @route-sdk/core@0.1.1

## 0.1.0

### Minor Changes

- fdf5d8c: First public release.

### Patch Changes

- Updated dependencies [fdf5d8c]
  - @route-sdk/core@0.1.0
