import { Surface } from "@/components/handoffs"
import { PasswordForm } from "@/components/PasswordForm"

export default function SecurityPage() {
  return (
    <Surface id="password-form" capability="account.change-password">
      <h1>Change password</h1>
      <PasswordForm />
    </Surface>
  )
}
