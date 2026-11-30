/** Words that make a field name look like a secret (docs/design/010 §3). */
const SECRET_WORDS = new Set([
  "password",
  "passwd",
  "passphrase",
  "pass",
  "secret",
  "token",
  "otp",
  "totp",
  "pin",
  "cvc",
  "cvv",
  "card",
  "iban",
  "ssn",
  "mfa",
  "cookie",
  "credential",
  "bearer",
  "authorization",
  "mnemonic",
])

/**
 * Two words that make a secret together, in either spelling: `signingKey` and `signing_key` are words, `apikey` is
 * one. No short abbreviations (review 0.15): `sk` and `pk` are DynamoDB keys, `pkey` a Postgres constraint suffix.
 */
const SECRET_PAIRS = [
  ["api", "key"],
  ["private", "key"],
  ["priv", "key"],
  ["access", "key"],
  ["signing", "key"],
  ["session", "key"],
  ["secret", "key"],
  ["card", "number"],
  ["seed", "phrase"],
  ["recovery", "code"],
  ["backup", "code"],
] as const

/** A field name's words: `newPassword`, `new_password` and `new-password` all give `new`, `password`. */
export function words(name: string): string[] {
  return name
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/** `tokens` → `token`, `credentials` → `credential`. Leaves `pass` and `ss` words alone. */
const singular = (word: string) =>
  word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word

/** Whether a field's name looks like it holds a secret. */
export function looksSecret(name: string): boolean {
  const parts = words(name).map(singular)
  if (parts.some((part) => SECRET_WORDS.has(part))) return true
  const joined = parts.join("")
  return SECRET_PAIRS.some(
    ([first, second]) =>
      joined.includes(`${first}${second}`) || parts.some((part, i) => part === first && parts[i + 1] === second),
  )
}
