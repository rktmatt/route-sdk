/** A loopback host name: what a `Host` header holds when the page was opened on this machine. */
export function isLoopbackHost(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/, "")
  return name === "localhost" || name.endsWith(".localhost") || name === "[::1]" || /^127(\.\d{1,3}){3}$/.test(name)
}

/** A loopback socket address, as Node reports it: IPv4, IPv6, or IPv4 mapped into IPv6. */
export function isLoopbackAddress(address: string): boolean {
  const plain = address.toLowerCase().replace(/^::ffff:/, "")
  return plain === "::1" || /^127(\.\d{1,3}){3}$/.test(plain)
}

/** The host name the request was sent to, from its `Host` header, or its URL when there is none. */
export function requestHostname(request: Request): string {
  const host = request.headers.get("host")
  try {
    return new URL(host ? `http://${host}` : request.url).hostname
  } catch {
    return ""
  }
}
