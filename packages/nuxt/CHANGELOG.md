# @route-sdk/nuxt

## 0.1.3

### Patch Changes

- 7c072ea: With Nuxt's experimental WebMCP on, a capability that one of Nuxt's agent tools calls without a source now runs as the agent, with the agent's grant and handoffs. Before, it ran as the person, so a tool wrapping a `confirm` action could complete it. New `runtime.agentScope()` for other integrations that run app code for an agent.
- Updated dependencies [7c072ea]
  - @route-sdk/client@0.1.3
  - @route-sdk/vue@0.1.3
  - @route-sdk/core@0.1.3
  - @route-sdk/inspector@0.1.3
  - @route-sdk/server@0.1.3

## 0.1.2

### Patch Changes

- ecbf443: Tested against UI SDK 0.1.0-beta.24, which is now the minimum for the `@ui-sdk/*` peer dependencies.
- Updated dependencies [ecbf443]
  - @route-sdk/client@0.1.2
  - @route-sdk/vue@0.1.2
  - @route-sdk/core@0.1.2
  - @route-sdk/inspector@0.1.2
  - @route-sdk/server@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [fc524db]
  - @route-sdk/core@0.1.1
  - @route-sdk/server@0.1.1
  - @route-sdk/client@0.1.1
  - @route-sdk/inspector@0.1.1
  - @route-sdk/vue@0.1.1

## 0.1.0

### Minor Changes

- fdf5d8c: First public release.

### Patch Changes

- Updated dependencies [fdf5d8c]
  - @route-sdk/client@0.1.0
  - @route-sdk/core@0.1.0
  - @route-sdk/inspector@0.1.0
  - @route-sdk/server@0.1.0
  - @route-sdk/vue@0.1.0
