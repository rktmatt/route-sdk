import { defineAction, defineQuery, type Capability } from "@route-sdk/core"
import { describe, expect, it } from "vitest"
import { z } from "zod"
import { looksSecret } from "../src/secrets.ts"
import { formatReport, validate } from "../src/validate.ts"

const base = { description: "Test.", owner: "user" as const, permission: () => true, handler: () => null }
const codes = (capabilities: Capability[], strict = false) => {
  const report = validate(capabilities, { strict })
  return {
    errors: report.errors.map((f) => [f.code, f.field ?? f.capability]),
    warnings: report.warnings.map((f) => [f.code, f.field ?? f.capability]),
  }
}

describe("looksSecret", () => {
  it("finds secret words in any casing", () => {
    const names = ["password", "newPassword", "new_password", "api-key", "apiKey", "OTP", "cardNumber", "cvc", "pin"]
    expect(names.filter(looksSecret)).toEqual(names)
  })

  it("finds keys, credentials and recovery material, in pairs and plurals (review 0.15)", () => {
    const names = [
      "privKey",
      "private_key",
      "signingKey",
      "sessionKey",
      "cookie",
      "credentials",
      "bearer",
      "authorization",
      "mnemonic",
      "seedPhrase",
      "passwords",
      "tokens",
      "secrets",
      "recoveryCodes",
      "backup_codes",
    ]
    expect(names.filter((name) => !looksSecret(name))).toEqual([])
  })

  it("leaves short and public keys alone", () => {
    expect(
      ["sk", "pk", "pkey", "pubkey", "publicKey", "keyName", "sessionId", "seed", "privacy"].filter(looksSecret),
    ).toEqual([])
  })

  it("leaves ordinary names alone", () => {
    expect(
      ["name", "email", "spinner", "opinion", "passenger", "cardigan", "tokenizer", "ship"].some(looksSecret),
    ).toBe(false)
  })
})

describe("validate", () => {
  it("errs on an unmarked secret field, and accepts secret: true or a reviewed secret: false", () => {
    const login = defineAction({
      ...base,
      id: "auth.login",
      input: z.object({ email: z.string(), password: z.string(), resetToken: z.string() }),
      fields: { password: { secret: true } },
    })
    expect(codes([login]).errors).toEqual([["unmarked-secret", "resetToken"]])

    const reviewed = defineAction({
      ...base,
      id: "auth.login",
      input: z.object({ password: z.string(), resetToken: z.string() }),
      fields: { password: { secret: true }, resetToken: { secret: false } },
    })
    expect(codes([reviewed]).errors).toEqual([])
  })

  it("errs on a nested secret, unless its top-level field is marked", () => {
    const pay = defineAction({
      ...base,
      id: "shop.pay",
      input: z.object({ billing: z.object({ cardNumber: z.string() }), items: z.array(z.object({ pin: z.string() })) }),
    })
    expect(codes([pay]).errors).toEqual([
      ["nested-secret", "billing.cardNumber"],
      ["nested-secret", "items[].pin"],
    ])
    const message = validate([pay]).errors[0]?.message
    expect(message).toContain("move it to the top level")
    expect(message).toContain("`fields: { billing: { secret: true } }`")
    const covered = defineAction({
      ...base,
      id: "shop.pay",
      input: z.object({ billing: z.object({ cardNumber: z.string() }) }),
      fields: { billing: { secret: true } },
    })
    expect(codes([covered]).errors).toEqual([])
  })

  it("errs without a permission function", () => {
    const open = { ...defineQuery({ ...base, id: "a.b", input: z.object({}) }), permission: undefined }
    expect(codes([open as unknown as Capability]).errors).toEqual([["no-permission", "a.b"]])
  })

  it("warns on an agent-reachable capability anyone may call", () => {
    const shared = defineQuery({ ...base, id: "a.shared", owner: "shared", input: z.object({}) })
    const guarded = defineQuery({
      ...base,
      id: "a.guarded",
      owner: "shared",
      input: z.object({}),
      permission: ({ principal }) => principal.authenticated,
    })
    const user = defineQuery({ ...base, id: "a.user", input: z.object({}) })
    expect(codes([shared, guarded, user]).warnings).toEqual([["open-permission", "a.shared"]])
  })

  it("warns on drafts, and errs on them with strict", () => {
    const draft = defineQuery({ ...base, id: "a.draft", draft: true, input: z.object({}) })
    expect(codes([draft]).warnings).toEqual([["draft", "a.draft"]])
    expect(codes([draft], true).errors).toEqual([["draft", "a.draft"]])
  })

  it("errs on a duplicate id and version", () => {
    const one = defineQuery({ ...base, id: "a.one", input: z.object({}) })
    expect(codes([one, one]).errors).toEqual([["duplicate", "a.one"]])
  })

  it("prints a summary line", () => {
    const login = defineAction({ ...base, id: "auth.login", input: z.object({ password: z.string() }) })
    expect(formatReport(validate([login]))).toMatch(
      /✖ auth\.login: "password" looks like a secret[\s\S]*1 error, 0 warnings\.$/,
    )
  })
})
