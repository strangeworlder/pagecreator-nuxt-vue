<script setup lang="ts">
import { computed, onMounted, ref } from "vue";

useHead({
  title: "Vahvista kirjautuminen | Gogam Admin",
  meta: [{ name: "robots", content: "noindex, nofollow" }],
});

const route = useRoute();
const requestUrl = useRequestURL();
const browserToken = ref("");
const browserError = ref("");

onMounted(() => {
  const searchParams = new URLSearchParams(window.location.search);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  browserToken.value = (searchParams.get("token") || hashParams.get("token") || "").trim();
  browserError.value = (searchParams.get("error") || "").trim();
});

const token = computed(() => {
  const q = route.query.token;
  const fromRoute =
    typeof q === "string" ? q.trim() : Array.isArray(q) ? String(q[0] || "").trim() : "";
  const fromRequestUrl = (requestUrl.searchParams.get("token") || "").trim();
  return fromRoute || fromRequestUrl || browserToken.value;
});

const submitting = ref(false);
const errorMessage = ref("");

const displayError = computed(() => {
  if (errorMessage.value) return errorMessage.value;
  const errParam =
    (typeof route.query.error === "string" ? route.query.error : "") ||
    requestUrl.searchParams.get("error") ||
    browserError.value;
  if (errParam === "invalid") {
    return "Kirjautumislinkki on vanhentunut tai jo käytetty.";
  }
  if (!token.value) {
    return "Vahvistuskoodi puuttuu osoitteesta. Avaa sähköpostiin saapunut kirjautumislinkki kokonaisuudessaan tai pyydä uusi linkki.";
  }
  return "";
});

async function confirmLogin(): Promise<void> {
  if (!token.value) {
    errorMessage.value =
      "Vahvistuskoodi puuttuu osoitteesta. Avaa sähköpostiin saapunut kirjautumislinkki kokonaisuudessaan tai pyydä uusi linkki.";
    return;
  }
  submitting.value = true;
  errorMessage.value = "";
  try {
    await $fetch("/api/admin/auth/verify", {
      method: "POST",
      body: { token: token.value },
    });
    if (import.meta.client) {
      window.location.assign("/admin");
      return;
    }
    await navigateTo("/admin");
  } catch (err: unknown) {
    const errData =
      err && typeof err === "object" && "data" in err
        ? (
            err as {
              data?: { userMessage?: string; message?: string; statusMessage?: string };
            }
          ).data
        : undefined;
    const msg = errData?.userMessage || errData?.message || errData?.statusMessage || "";
    errorMessage.value = msg || "Kirjautumislinkki on vanhentunut tai jo käytetty.";
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="verify-wrap">
    <BasePanel as="main" class="verify-card">
      <h1>Vahvista hallintakirjautuminen</h1>
      <p>
        Klikkaa alla olevaa painiketta kirjautuaksesi sisään <code>gogam.eu</code>
        Fediverse-hallintanäkymään.
      </p>

      <p v-if="displayError" class="verify-error">{{ displayError }}</p>

      <form
        method="POST"
        action="/api/admin/auth/verify"
        class="verify-actions"
        @submit.prevent="confirmLogin"
      >
        <input type="hidden" name="token" :value="token" />
        <button type="submit" class="btn-primary" :disabled="submitting || !token">
          {{ submitting ? "Vahvistetaan..." : "Vahvista ja siirry hallintanäkymään →" }}
        </button>
        <NuxtLink to="/admin" class="back-link">Palaa kirjautumissivulle</NuxtLink>
      </form>
    </BasePanel>
  </div>
</template>

<style scoped>
.verify-wrap {
  max-width: 520px;
  margin: var(--space-2xl) auto;
  padding: 0 var(--space-md);
}

.verify-card {
  border: 1px solid var(--color-border);
}

.verify-card h1 {
  margin-top: 0;
  font-size: var(--h3-font-size);
}

.verify-error {
  color: var(--color-caution);
  background: var(--color-caution-bg);
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-sm);
}

.verify-actions {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
  margin-top: var(--space-lg);
}

.btn-primary {
  appearance: none;
  border: 1px solid var(--color-accent);
  background: var(--color-accent);
  color: #ffffff;
  padding: 10px 16px;
  border-radius: var(--radius-sm);
  font-size: var(--size-3);
  cursor: pointer;
}

.btn-primary:disabled {
  opacity: var(--opacity-disabled);
  cursor: not-allowed;
}

.back-link {
  color: var(--color-accent);
  text-decoration: none;
  font-size: var(--size-2);
}
</style>
