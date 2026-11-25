import { Match, Switch } from "solid-js"
import { HandoffsProvider, Surface } from "./handoffs.tsx"
import { NotificationsForm } from "./NotificationsForm.tsx"
import { PasswordForm } from "./PasswordForm.tsx"
import { ProfileForm } from "./ProfileForm.tsx"
import { link, path } from "./router.ts"

export function App() {
  return (
    <HandoffsProvider>
      <div class="app">
        <header>
          <div>
            <strong>Account</strong> <span class="muted">· Solid + Route SDK</span>
          </div>
          <nav>
            <a href="/" onClick={link}>
              Home
            </a>
            <a href="/settings/profile" onClick={link}>
              Profile
            </a>
            <a href="/settings/notifications" onClick={link}>
              Notifications
            </a>
            <a href="/settings/security" onClick={link}>
              Security
            </a>
          </nav>
        </header>
        <Switch fallback={<Home />}>
          <Match when={path() === "/settings/profile"}>
            <Surface id="profile-form" capability="account.update-profile">
              <h1>Profile</h1>
              <ProfileForm />
            </Surface>
          </Match>
          <Match when={path() === "/settings/notifications"}>
            <Surface id="notifications-form" capability="account.update-notifications">
              <h1>Notifications</h1>
              <NotificationsForm />
            </Surface>
          </Match>
          <Match when={path() === "/settings/security"}>
            <Surface id="password-form" capability="account.change-password">
              <h1>Change password</h1>
              <PasswordForm />
            </Surface>
          </Match>
        </Switch>
      </div>
    </HandoffsProvider>
  )
}

function Home() {
  return (
    <section class="surface">
      <h1>Welcome back</h1>
      <p>
        Ask an agent to rename you, change your notifications or your password. It finds what this app can do through{" "}
        <code>window.routeSdk</code>, not by clicking around.
      </p>
      <p class="muted">
        Try <code>await routeSdk.discover()</code> in the console.
      </p>
    </section>
  )
}
