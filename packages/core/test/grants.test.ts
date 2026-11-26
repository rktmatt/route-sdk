import { expect, it } from "vitest"
import { isGrantActive, isScope, scopeMatches } from "../src/index.ts"

it("accepts ids, prefix globs and *", () => {
  for (const scope of ["*", "account.update-profile", "account.*", "account", "billing.invoices.*"]) {
    expect(isScope(scope)).toBe(true)
  }
  for (const scope of ["", "Account.x", "account.*.x", "*.update", "account.", "acc ount", "**"]) {
    expect(isScope(scope)).toBe(false)
  }
})

it("matches ids exactly and globs by whole segments", () => {
  expect(scopeMatches(["account.update-profile"], "account.update-profile")).toBe(true)
  expect(scopeMatches(["account.update-profile"], "account.update-profile-photo")).toBe(false)
  expect(scopeMatches(["account.*"], "account.change-password")).toBe(true)
  expect(scopeMatches(["account.*"], "accounting.export")).toBe(false)
  expect(scopeMatches(["account.*"], "account")).toBe(false)
  expect(scopeMatches(["*"], "anything.at-all")).toBe(true)
  expect(scopeMatches([], "account.x")).toBe(false)
})

it("treats a revoked or expired grant as inactive", () => {
  const grant = {
    id: "g",
    userId: "u",
    sessionId: "s",
    agent: { name: "a" },
    scopes: ["*"],
    createdAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "2026-01-01T08:00:00.000Z",
  }
  expect(isGrantActive(grant, new Date("2026-01-01T07:59:59.000Z"))).toBe(true)
  expect(isGrantActive(grant, new Date("2026-01-01T08:00:00.000Z"))).toBe(false)
  expect(isGrantActive({ ...grant, revokedAt: "2026-01-01T01:00:00.000Z" }, new Date("2026-01-01T02:00:00.000Z"))).toBe(
    false,
  )
})
