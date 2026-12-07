---
"@route-sdk/core": patch
"@route-sdk/server": patch
"@route-sdk/client": patch
"@route-sdk/web": patch
---

With delegation grants on, the manifest says so (`grants: { defaultTtlMs, maxTtlMs }`), and the client asks the person for a grant before an agent's first call to a capability, instead of after a refused request that left a 401 or 403 in the console. `@route-sdk/web` now needs `@ui-sdk/web` 0.1.0-beta.17 or later.
