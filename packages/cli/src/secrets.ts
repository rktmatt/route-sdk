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
])

/** Compounds that are secrets even when written as one word. */
const SECRET_COMPOUNDS = ["apikey", "privatekey", "accesskey", "cardnumber"]

/** A field name's words: `newPassword`, `new_password` and `new-password` all give `new`, `password`. */
export function words(name: string): string[] {
  return name
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replaceAll(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/** Whether a field's name looks like it holds a secret. */
export function looksSecret(name: string): boolean {
  const parts = words(name)
  if (parts.some((part) => SECRET_WORDS.has(part))) return true
  const joined = parts.join("")
  return SECRET_COMPOUNDS.some((compound) => joined.includes(compound))
}
