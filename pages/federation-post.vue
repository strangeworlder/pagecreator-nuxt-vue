<script setup lang="ts">
import { computed } from "vue";
import FediverseThread from "~/components/molecules/FediverseThread.vue";
import MicroblogPostCard from "~/components/molecules/MicroblogPostCard.vue";
import PageFooter from "~/components/molecules/PageFooter.vue";
import type { PublicActor, PublicPost, PublicReply } from "~/types/fediverse";
import { buildMicroblogPostGraph } from "~/utils/knowledgeGraph";

interface PostApiResponse {
  actor: PublicActor | null;
  post: PublicPost;
  replies: PublicReply[];
}

const route = useRoute();
const runtime = useRuntimeConfig();
const siteUrl = String(runtime.public.siteUrl || "https://gogam.eu").replace(/\/$/, "");
const siteName = String(runtime.public.siteName || "Gogam");

const handle = computed(() => String(route.params.handle || "").toLowerCase());
const postId = computed(() => String(route.params.postId || ""));

if ((handle.value !== "petri" && handle.value !== "gogam") || !postId.value) {
  throw createError({ statusCode: 404, statusMessage: "Post not found", fatal: true });
}

const { data, error } = await useFetch<PostApiResponse>(
  () => `/api/microblog/posts/${postId.value}`,
);

if (error.value || !data.value?.post || data.value.post.actorHandle !== handle.value) {
  throw createError({ statusCode: 404, statusMessage: "Post not found", fatal: true });
}

const post = computed(() => data.value?.post as PublicPost);
const actor = computed(
  () =>
    data.value?.actor ?? {
      handle: handle.value as "petri" | "gogam",
      actorType: handle.value === "petri" ? ("Person" as const) : ("Organization" as const),
      displayName: handle.value === "petri" ? "Petri Leinonen" : "Gogam",
      summaryFi: "",
      summaryEn: "",
      avatarUrl: "/gogam-logo.png",
      headerUrl: null,
    },
);
const replies = computed(() => data.value?.replies ?? []);

useHead(() => {
  const p = post.value;
  const act = actor.value;
  const jsonLd = buildMicroblogPostGraph(p, act, siteUrl, siteName);
  const plainSnippet = p.contentMarkdown
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`>#]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
  const title = `${act.displayName}: ${plainSnippet.slice(0, 60)} | ${siteName}`;
  const pageUrl = `${siteUrl}/@${p.actorHandle}/${p.id}`;

  return {
    title,
    htmlAttrs: { lang: p.lang || "fi" },
    meta: [
      { name: "description", content: plainSnippet },
      { property: "og:title", content: title },
      { property: "og:description", content: plainSnippet },
      { property: "og:type", content: "article" },
      { property: "og:url", content: pageUrl },
      { name: "fediverse:creator", content: `@${p.actorHandle}@gogam.eu` },
    ],
    link: [
      { rel: "canonical", href: pageUrl },
      {
        rel: "alternate",
        type: "application/activity+json",
        href: `${siteUrl}/ap/posts/${p.id}`,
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
  <div class="post-page">
    <nav class="post-breadcrumb">
      <NuxtLink :to="`/@${handle}`" class="back-link">
        ← Takaisin profiiliin @{{ handle }}@gogam.eu
      </NuxtLink>
    </nav>

    <main>
      <MicroblogPostCard :post="post" :actor="actor" compact />
      <FediverseThread :post="post" :replies="replies" :site-url="siteUrl" />
    </main>

    <PageFooter />
  </div>
</template>

<style scoped>
.post-page {
  max-width: 820px;
  margin: 0 auto;
  padding: var(--space-lg) var(--space-md);
}

.post-breadcrumb {
  margin-bottom: var(--space-lg);
}

.back-link {
  color: var(--color-accent);
  text-decoration: none;
  font-size: var(--size-2);
}

.back-link:hover {
  text-decoration: underline;
}
</style>
