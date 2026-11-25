<script lang="ts">
  import NotificationsForm from "#lib/NotificationsForm.svelte"
  import Surface from "#lib/Surface.svelte"
</script>

<Surface id="notifications-form" capability="account.update-notifications">
  <h1>Notifications</h1>
  <NotificationsForm />
</Surface>
