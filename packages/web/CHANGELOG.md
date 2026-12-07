# @route-sdk/web

## 0.1.3

### Patch Changes

- Updated dependencies [7c072ea]
  - @route-sdk/client@0.1.3

## 0.1.2

### Patch Changes

- ecbf443: Tested against UI SDK 0.1.0-beta.24, which is now the minimum for the `@ui-sdk/*` peer dependencies.
- Updated dependencies [ecbf443]
  - @route-sdk/client@0.1.2

## 0.1.1

### Patch Changes

- fc524db: With delegation grants on, the manifest says so (`grants: { defaultTtlMs, maxTtlMs }`), and the client asks the person for a grant before an agent's first call to a capability, instead of after a refused request that left a 401 or 403 in the console. `@route-sdk/web` now needs `@ui-sdk/web` 0.1.0-beta.17 or later.
- Updated dependencies [fc524db]
  - @route-sdk/client@0.1.1

## 0.1.0

### Minor Changes

- fdf5d8c: First public release.

### Patch Changes

- Updated dependencies [fdf5d8c]
  - @route-sdk/client@0.1.0
