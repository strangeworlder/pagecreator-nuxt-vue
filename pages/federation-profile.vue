<script setup lang="ts">
import { computed, ref } from "vue";
import FediverseInteractEnhanced from "~/components/molecules/FediverseInteractEnhanced.client.vue";
import MicroblogPostCard from "~/components/molecules/MicroblogPostCard.vue";
import PageFooter from "~/components/molecules/PageFooter.vue";
import PageHeader from "~/components/molecules/PageHeader.vue";
import type { PublicActor, PublicPost } from "~/types/fediverse";
import { buildMicroblogProfileGraph } from "~/utils/knowledgeGraph";

interface ProfileApiResponse {
  actor: PublicActor;
  followerCount: number;
  posts: PublicPost[];
}

const route = useRoute();
const runtime = useRuntimeConfig();
const siteUrl = String(runtime.public.siteUrl || "https://gogam.eu").replace(/\/$/, "");
const siteName = String(runtime.public.siteName || "Gogam");

const handle = computed(() => String(route.params.handle || "").toLowerCase());
const selectedLang = ref<"all" | "fi" | "en">("all");
const selectedTag = computed(() =>
  typeof route.query.tag === "string" && route.query.tag.trim() ? route.query.tag.trim() : "",
);

if (handle.value !== "petri" && handle.value !== "gogam") {
  throw createError({ statusCode: 404, statusMessage: "Profile not found", fatal: true });
}

const { data, error } = await useFetch<ProfileApiResponse>(
  () => `/api/microblog/profile/${handle.value}`,
  {
    query: computed(() => ({
      lang: selectedLang.value === "all" ? undefined : selectedLang.value,
      tag: selectedTag.value || undefined,
    })),
    watch: [handle, selectedLang, selectedTag],
  },
);

if (error.value || !data.value?.actor) {
  throw createError({ statusCode: 404, statusMessage: "Profile not found", fatal: true });
}

const actor = computed(() => data.value?.actor);
const posts = computed(() => data.value?.posts ?? []);
const followerCount = computed(() => data.value?.followerCount ?? 0);
const otherHandle = computed(() => (handle.value === "petri" ? "gogam" : "petri"));
const apActorUri = computed(() => `${siteUrl}/ap/users/${handle.value}`);
const fullHandle = computed(() => `@${handle.value}@gogam.eu`);

useHead(() => {
  const act = actor.value;
  if (!act) return {};
  const jsonLd = buildMicroblogProfileGraph(act, siteUrl, siteName);
  const title = `${act.displayName} (${fullHandle.value}) | ${siteName}`;
  const description = act.summaryFi || act.summaryEn;
  const pageUrl = `${siteUrl}/@${act.handle}`;

  return {
    title,
    htmlAttrs: { lang: "fi" },
    meta: [
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "profile" },
      { property: "og:url", content: pageUrl },
      { name: "fediverse:creator", content: fullHandle.value },
    ],
    link: [
      { rel: "canonical", href: pageUrl },
      {
        rel: "alternate",
        type: "application/activity+json",
        href: apActorUri.value,
      },
    ],
    script: [
      {
        type: "application/ld+json",
        innerHTML: JSON.stringify(jsonLd),
      },
    ],
  };
});
</script>

<template>
  <div class="microblog-page">
    <PageHeader
      v-if="actor"
      :title="`${actor.displayName} (${fullHandle})`"
      :description="actor.summaryFi"
    />

    <main v-if="actor" class="microblog-main">
      <BasePanel as="section" class="profile-panel">
        <div class="profile-top">
          <div class="profile-identity">
            <img
              :src="actor.avatarUrl || '/gogam-logo.png'"
              :alt="actor.displayName"
              width="64"
              height="64"
              class="profile-avatar"
            />
            <div>
              <h2 class="profile-name">{{ actor.displayName }}</h2>
              <p class="profile-handle">{{ fullHandle }}</p>
              <p class="profile-stats">
                Seuraajat Fediversessä: <strong>{{ followerCount }}</strong>
                &middot;
                <NuxtLink :to="`/@${otherHandle}`" class="profile-switch">
                  Katso myös @{{ otherHandle }}@gogam.eu →
                </NuxtLink>
              </p>
            </div>
          </div>

          <p class="profile-bio-en">{{ actor.summaryEn }}</p>

          <ClientOnly>
            <FediverseInteractEnhanced
              :target-uri="apActorUri"
              :handle-text="fullHandle"
              label="Seuraa omalta Fediverse-tililtäsi"
            />
          </ClientOnly>
        </div>
      </BasePanel>

      <div class="filter-bar">
        <div class="lang-filters" role="group" aria-label="Kielisuodatin">
          <button
            type="button"
            class="filter-btn"
            :class="{ active: selectedLang === 'all' }"
            @click="selectedLang = 'all'"
          >
            Kaikki kielet
          </button>
          <button
            type="button"
            class="filter-btn"
            :class="{ active: selectedLang === 'fi' }"
            @click="selectedLang = 'fi'"
          >
            Suomi
          </button>
          <button
            type="button"
            class="filter-btn"
            :class="{ active: selectedLang === 'en' }"
            @click="selectedLang = 'en'"
          >
            English
          </button>
        </div>

        <div v-if="selectedTag" class="active-tag">
          Suodatin: <strong>#{{ selectedTag }}</strong>
          <NuxtLink :to="`/@${handle}`" class="clear-tag">Tyhjennä</NuxtLink>
        </div>
      </div>

      <section v-if="posts.length > 0" aria-label="Mikroblogiviestit">
        <MicroblogPostCard
          v-for="post in posts"
          :key="post.id"
          :post="post"
          :actor="actor"
        />
      </section>

      <BasePanel v-else class="empty-feed">
        <p>Ei vielä julkaistuja viestejä valitulla suodattimella.</p>
      </BasePanel>
    </main>

    <PageFooter />
  </div>
</template>

<style scoped>
.microblog-page {
  max-width: 820px;
  margin: 0 auto;
  padding: 0 var(--space-md);
}

.microblog-main {
  margin-bottom: var(--space-2xl);
}

.profile-panel {
  border: 1px solid var(--color-border);
  margin-bottom: var(--space-lg);
}

.profile-identity {
  display: flex;
  align-items: center;
  gap: var(--space-md);
  margin-bottom: var(--space-md);
}

.profile-avatar {
  width: 64px;
  height: 64px;
  border-radius: var(--radius-md);
  object-fit: cover;
  border: 1px solid var(--color-border);
}

.profile-name {
  margin: 0;
  font-size: var(--h3-font-size);
}

.profile-handle {
  margin: 2px 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: var(--size-2);
  color: var(--color-muted);
}

.profile-stats {
  margin: var(--space-xs) 0 0 0;
  font-size: var(--size-2);
  color: var(--color-muted);
}

.profile-switch {
  color: var(--color-accent);
  text-decoration: none;
}

.profile-switch:hover {
  text-decoration: underline;
}

.profile-bio-en {
  margin: 0 0 var(--space-md) 0;
  font-size: var(--size-2);
  color: var(--color-muted);
}

.filter-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-sm);
  margin-bottom: var(--space-lg);
}

.lang-filters {
  display: flex;
  gap: var(--space-xs);
}

.filter-btn {
  appearance: none;
  border: 1px solid var(--color-border);
  background: transparent;
  color: var(--color-fg);
  padding: 5px 12px;
  border-radius: var(--radius-sm);
  font-size: var(--size-2);
  cursor: pointer;
}

.filter-btn.active {
  background: var(--color-accent);
  border-color: var(--color-accent);
  color: #ffffff;
}

.active-tag {
  font-size: var(--size-2);
  color: var(--color-muted);
  display: flex;
  align-items: center;
  gap: var(--space-sm);
}

.clear-tag {
  color: var(--color-accent);
  text-decoration: none;
}

.empty-feed {
  border: 1px solid var(--color-border);
  text-align: center;
  color: var(--color-muted);
}
</style>
