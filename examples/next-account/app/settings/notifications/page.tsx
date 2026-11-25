import { Surface } from "@/components/handoffs"
import { NotificationsForm } from "@/components/NotificationsForm"

export default function NotificationsPage() {
  return (
    <Surface id="notifications-form" capability="account.update-notifications">
      <h1>Notifications</h1>
      <NotificationsForm />
    </Surface>
  )
}
