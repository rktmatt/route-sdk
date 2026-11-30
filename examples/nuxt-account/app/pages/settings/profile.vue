<script setup lang="ts">
const home = useAppConfig().demoHome
</script>

<template>
  <UiContainer class="py-10">
    <NuxtLink :to="home" class="text-sm text-muted hover:text-default">← Home</NuxtLink>
    <AgentSurface id="profile-form" capability="account.update-profile" class="mt-6 max-w-lg">
      <h1 class="mb-6 text-2xl font-semibold">Profile</h1>
      <ProfileForm />
    </AgentSurface>
  </UiContainer>
</template>
