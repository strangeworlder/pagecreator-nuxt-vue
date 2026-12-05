<script setup lang="ts">
import { computed } from "vue";
import type { PublicPost, PublicReply } from "~/types/fediverse";
import FediverseInteractEnhanced from "./FediverseInteractEnhanced.client.vue";

const props = defineProps<{
  post: PublicPost;
  replies: PublicReply[];
  siteUrl?: string;
}>();

const runtime = useRuntimeConfig();
const baseUrl = computed(() =>
  String(props.siteUrl || runtime.public.siteUrl || "https://gogam.eu").replace(/\/$/, ""),
);

const apObjectUri = computed(() => `${baseUrl.value}/ap/posts/${props.post.id}`);
const postPermalink = computed(() => `/@${props.post.actorHandle}/${props.post.id}`);

function formatReplyDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("fi-FI", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
</script>

<template>
  <BasePanel as="section" class="fediverse-thread">
    <div class="thread-header">
      <div>
        <h3 class="thread-heading">Keskustelu Fediversessä</h3>
        <p class="thread-meta">
          Yhteensä {{ post.totalReplyCount }} vastausta Fediversessä
          <template v-if="replies.length < post.totalReplyCount">
            (näytetään {{ replies.length }} kuratoitua vastausta sivustolla — kaikki vastaukset ovat luettavissa omasta Mastodon- tai Fediverse-sovelluksestasi)
          </template>.
        </p>
      </div>
      <NuxtLink :to="postPermalink" class="thread-permalink">
        Mikroblogimerkintä →
      </NuxtLink>
    </div>

    <ClientOnly>
      <FediverseInteractEnhanced
        :target-uri="apObjectUri"
        label="Katso koko reaaliaikainen keskustelu & vastaa Mastodonista"
      />
      <template #fallback>
        <p class="thread-fallback">
          Vastaa tai hae koko keskustelu omasta Mastodon-sovelluksestasi osoitteella:
          <code>{{ apObjectUri }}</code>
        </p>
      </template>
    </ClientOnly>

    <ul v-if="replies.length > 0" class="reply-list">
      <li
        v-for="reply in replies"
        :key="reply.id"
        class="reply-item"
        :class="{ 'own-reply': reply.isOwnReply }"
      >
        <div class="reply-author-row">
          <a
            :href="reply.authorUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="reply-author-name"
          >
            {{ reply.authorName }}
          </a>
          <span class="reply-author-handle">{{ reply.authorHandle }}</span>
          <time :datetime="reply.publishedAt" class="reply-time">
            {{ formatReplyDate(reply.publishedAt) }}
          </time>
        </div>
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div class="reply-body" v-html="reply.contentHtml" />
      </li>
    </ul>

    <p v-else class="thread-empty">
      Ei vielä sivustolle nostettuja vastauksia. Voit aloittaa keskustelun vastaamalla tähän julkaisuun omalta Fediverse-tililtäsi!
    </p>
  </BasePanel>
</template>

<style scoped>
.fediverse-thread {
  margin-top: var(--space-2xl);
  border: 1px solid var(--color-border);
}

.thread-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: var(--space-sm);
}

.thread-heading {
  margin: 0 0 var(--space-xs) 0;
  font-size: var(--h4-font-size);
}

.thread-meta {
  margin: 0;
  font-size: var(--size-2);
  color: var(--color-muted);
}

.thread-permalink {
  font-size: var(--size-2);
  color: var(--color-accent);
  text-decoration: none;
  white-space: nowrap;
}

.thread-permalink:hover {
  text-decoration: underline;
}

.thread-fallback {
  font-size: var(--size-2);
  color: var(--color-muted);
  margin: var(--space-sm) 0 0 0;
}

.reply-list {
  list-style: none;
  padding: 0;
  margin: var(--space-lg) 0 0 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
}

.reply-item {
  border-left: 3px solid var(--color-border);
  padding: var(--space-sm) var(--space-md);
  background: var(--color-bg);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
}

.reply-item.own-reply {
  border-left-color: var(--color-accent);
}

.reply-author-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-sm);
  margin-bottom: var(--space-xs);
  font-size: var(--size-2);
}

.reply-author-name {
  font-weight: var(--font-weight-semibold);
  color: var(--color-fg);
  text-decoration: none;
}

.reply-author-name:hover {
  color: var(--color-accent);
  text-decoration: underline;
}

.reply-author-handle,
.reply-time {
  color: var(--color-muted);
  font-size: var(--size-1);
}

.reply-body :deep(p) {
  margin: 0 0 var(--space-xs) 0;
}

.reply-body :deep(p:last-child) {
  margin-bottom: 0;
}

.reply-body :deep(a) {
  color: var(--color-accent);
}

.thread-empty {
  margin: var(--space-md) 0 0 0;
  font-size: var(--size-2);
  color: var(--color-muted);
}
</style>
