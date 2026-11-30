<script setup lang="ts">
const home = useAppConfig().demoHome
</script>

<template>
  <UiContainer class="py-10">
    <NuxtLink :to="home" class="text-sm text-muted hover:text-default">← Home</NuxtLink>
    <AgentSurface id="password-form" capability="account.change-password" class="mt-6 max-w-lg">
      <h1 id="password" class="mb-6 text-2xl font-semibold">Change password</h1>
      <PasswordChangeForm />
    </AgentSurface>
    <ConnectedAgents class="mt-12" />
  </UiContainer>
</template>
