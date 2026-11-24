# Route SDK

Make websites natively operable by humans and AI agents: expose business capabilities as discoverable, executable primitives, bound to the UI that presents them.

Route SDK builds on [UI SDK](https://ui-sdk.dev) (Vercel Labs). It is an independent project, not affiliated with Vercel.

> Status: Phase 1 scaffold. APIs are unstable and mostly stubbed.

## Packages

| Package | Purpose |
|---|---|
| `@route-sdk/core` | `defineQuery`, `defineAction`, policy types, manifest builder |
| `@route-sdk/server` | Fetch-standard handler for the manifest and capability endpoints |
| `@route-sdk/client` | Browser bridge: `discover`, `open`, `act`, wrapping UI SDK's agent |
| `@route-sdk/vue` | `useSurface`, `useRouteAgent` |
| `@route-sdk/nuxt` | Nuxt module wiring server, client and router |

`examples/nuxt-account` is the Phase 1 demo app (Nuxt + Nuxt UI).

## Development

Requires Node 22+ and pnpm.

```sh
pnpm install
pnpm build        # build all packages
pnpm typecheck
pnpm test
pnpm dev:example  # build packages, then run the Nuxt example
```

## Design

See [docs/design/001-architecture-decisions.md](docs/design/001-architecture-decisions.md).

## License

Apache-2.0
