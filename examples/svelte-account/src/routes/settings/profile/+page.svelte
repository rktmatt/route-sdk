<script lang="ts">
  import ProfileForm from "#lib/ProfileForm.svelte"
  import Surface from "#lib/Surface.svelte"
</script>

<Surface id="profile-form" capability="account.update-profile">
  <h1>Profile</h1>
  <ProfileForm />
</Surface>
