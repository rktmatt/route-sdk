/**
 * Where two JSON-like values differ, as paths. Key order doesn't count: a store may hand a checkpoint back with its
 * keys reordered (Postgres `jsonb` does).
 */
export function differences(a: unknown, b: unknown, path = "$"): string[] {
  if (Object.is(a, b)) return []
  if (Array.isArray(a) && Array.isArray(b)) {
    const found: string[] = []
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      found.push(...(i < a.length && i < b.length ? differences(a[i], b[i], `${path}[${i}]`) : [`${path}[${i}]`]))
    }
    return found
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    const found: string[] = []
    for (const key of [...keys].toSorted()) {
      // A missing key and an undefined one are the same once stored as JSON.
      if (a[key] === undefined && b[key] === undefined) continue
      found.push(...differences(a[key], b[key], `${path}.${key}`))
    }
    return found
  }
  return [path]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
