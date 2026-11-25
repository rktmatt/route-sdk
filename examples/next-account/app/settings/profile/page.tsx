import { Surface } from "@/components/handoffs"
import { ProfileForm } from "@/components/ProfileForm"

export default function ProfilePage() {
  return (
    <Surface id="profile-form" capability="account.update-profile">
      <h1>Profile</h1>
      <ProfileForm />
    </Surface>
  )
}
