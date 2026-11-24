import { randomUUID } from "node:crypto"
import { defineEventHandler, getCookie, setCookie } from "h3"
import { SESSION_COOKIE } from "../utils/account-store"

// Demo only: gives each browser its own fake account. A real app has a real session.
export default defineEventHandler((event) => {
  if (getCookie(event, SESSION_COOKIE)) return
  setCookie(event, SESSION_COOKIE, randomUUID(), {
    httpOnly: true,
    sameSite: "lax",
    secure: !import.meta.dev,
    path: "/",
    maxAge: 60 * 60 * 24,
  })
})
