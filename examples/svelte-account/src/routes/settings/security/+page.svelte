<script lang="ts">
  import PasswordForm from "#lib/PasswordForm.svelte"
  import Surface from "#lib/Surface.svelte"
</script>

<Surface id="password-form" capability="account.change-password">
  <h1>Change password</h1>
  <PasswordForm />
</Surface>
