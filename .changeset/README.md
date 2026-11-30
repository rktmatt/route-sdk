# Changesets

Each change that users will notice gets a changeset: run `pnpm changeset`, pick the bump, and describe the change for the changelog. All packages are released together, with one version.

On `main`, the release workflow opens a "Version packages" pull request that applies the pending changesets. Merging it publishes to npm.
