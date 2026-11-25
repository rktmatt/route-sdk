import { HandoffsProvider } from "./handoffs.tsx"
import { NotificationsForm } from "./NotificationsForm.tsx"
import { PasswordForm } from "./PasswordForm.tsx"
import { ProfileForm } from "./ProfileForm.tsx"
import { Link, usePath } from "./router.ts"
import { Surface } from "./handoffs.tsx"

export function App() {
  const path = usePath()
  return (
    <HandoffsProvider>
      <div className="app">
        <header>
          <div>
            <strong>Account</strong> <span className="muted">· React + Route SDK</span>
          </div>
          <nav>
            <Link href="/">Home</Link>
            <Link href="/settings/profile">Profile</Link>
            <Link href="/settings/notifications">Notifications</Link>
            <Link href="/settings/security">Security</Link>
          </nav>
        </header>
        {path === "/settings/profile" ? (
          <Surface id="profile-form" capability="account.update-profile">
            <h1>Profile</h1>
            <ProfileForm />
          </Surface>
        ) : path === "/settings/notifications" ? (
          <Surface id="notifications-form" capability="account.update-notifications">
            <h1>Notifications</h1>
            <NotificationsForm />
          </Surface>
        ) : path === "/settings/security" ? (
          <Surface id="password-form" capability="account.change-password">
            <h1>Change password</h1>
            <PasswordForm />
          </Surface>
        ) : (
          <Home />
        )}
      </div>
    </HandoffsProvider>
  )
}

function Home() {
  return (
    <section className="surface">
      <h1>Welcome back</h1>
      <p>
        Ask an agent to rename you, change your notifications or your password. It finds what this app can do through{" "}
        <code>window.routeSdk</code>, not by clicking around.
      </p>
      <p className="muted">
        Try <code>await routeSdk.discover()</code> in the console.
      </p>
    </section>
  )
}
