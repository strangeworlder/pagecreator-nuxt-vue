<script setup lang="ts">
import { computed } from "vue";
import type { PublicActor, PublicPost } from "~/types/fediverse";

const props = withDefaults(
  defineProps<{
    post: PublicPost;
    actor?: PublicActor | null;
    compact?: boolean;
  }>(),
  {
    actor: null,
    compact: false,
  },
);

const displayName = computed(
  () =>
    props.actor?.displayName || (props.post.actorHandle === "petri" ? "Petri Leinonen" : "Gogam"),
);

const handleLabel = computed(() => `@${props.post.actorHandle}@gogam.eu`);
const profileUrl = computed(() => `/@${props.post.actorHandle}`);
const postUrl = computed(() => `/@${props.post.actorHandle}/${props.post.id}`);

const formattedDate = computed(() => {
  const d = new Date(props.post.publishedAt);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(props.post.lang === "en" ? "en-US" : "fi-FI", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
});
</script>

<template>
  <article class="micro-card">
    <header class="micro-card-header">
      <div class="micro-author">
        <NuxtLink :to="profileUrl" class="micro-author-name">{{ displayName }}</NuxtLink>
        <span class="micro-author-handle">{{ handleLabel }}</span>
      </div>
      <div class="micro-meta">
        <span class="micro-lang-pill">{{ post.lang.toUpperCase() }}</span>
        <NuxtLink :to="postUrl" class="micro-time">
          <time :datetime="post.publishedAt">{{ formattedDate }}</time>
        </NuxtLink>
      </div>
    </header>

    <details v-if="post.summaryCw" class="micro-cw">
      <summary class="micro-cw-summary">
        <span class="micro-cw-label">Sisältövaroitus / CW:</span> {{ post.summaryCw }}
      </summary>
      <div class="micro-cw-body">
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div class="micro-content prose" v-html="post.contentHtml" />
        <div v-if="post.media.length > 0" class="micro-media-grid" :class="`count-${post.media.length}`">
          <figure v-for="item in post.media" :key="item.id" class="micro-media-item">
            <img
              :src="item.url"
              :alt="item.altText || 'Kuvaliite'"
              :width="item.width"
              :height="item.height"
              loading="lazy"
            />
          </figure>
        </div>
      </div>
    </details>

    <template v-else>
      <!-- eslint-disable-next-line vue/no-v-html -->
      <div class="micro-content prose" v-html="post.contentHtml" />
      <div v-if="post.media.length > 0" class="micro-media-grid" :class="`count-${post.media.length}`">
        <figure v-for="item in post.media" :key="item.id" class="micro-media-item">
          <img
            :src="item.url"
            :alt="item.altText || 'Kuvaliite'"
            :width="item.width"
            :height="item.height"
            loading="lazy"
          />
        </figure>
      </div>
    </template>

    <footer class="micro-card-footer">
      <div class="micro-stats">
        <span title="Vastaukset Fediversessä">Vastaukset: {{ post.totalReplyCount }}</span>
        <span title="Jaot / Boosts">Jaot: {{ post.announceCount }}</span>
        <span title="Tykkäykset">Tykkäykset: {{ post.likeCount }}</span>
      </div>
      <div class="micro-links">
        <NuxtLink v-if="post.articlePath" :to="post.articlePath" class="micro-link">
          Lue artikkeli →
        </NuxtLink>
        <NuxtLink v-if="!compact" :to="postUrl" class="micro-link">
          Avaa keskustelu →
        </NuxtLink>
      </div>
    </footer>
  </article>
</template>

<style scoped>
.micro-card {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  padding: var(--space-lg);
  margin-bottom: var(--space-md);
}

.micro-card-header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--space-sm);
  margin-bottom: var(--space-md);
}

.micro-author {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-sm);
}

.micro-author-name {
  font-weight: var(--font-weight-semibold);
  color: var(--color-fg);
  text-decoration: none;
}

.micro-author-name:hover {
  color: var(--color-accent);
  text-decoration: underline;
}

.micro-author-handle {
  font-size: var(--size-2);
  color: var(--color-muted);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.micro-meta {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  font-size: var(--size-1);
  color: var(--color-muted);
}

.micro-lang-pill {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  padding: 1px 6px;
  font-size: 11px;
  letter-spacing: 0.05em;
}

.micro-time {
  color: var(--color-muted);
  text-decoration: none;
}

.micro-time:hover {
  color: var(--color-accent);
  text-decoration: underline;
}

.micro-cw {
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  padding: var(--space-sm) var(--space-md);
  background: var(--color-bg-mute);
}

.micro-cw-summary {
  cursor: pointer;
  font-weight: var(--font-weight-medium);
}

.micro-cw-label {
  color: var(--color-warning);
}

.micro-cw-body {
  margin-top: var(--space-md);
}

.micro-content :deep(p:last-child) {
  margin-bottom: 0;
}

.micro-content :deep(a) {
  color: var(--color-accent);
  word-break: break-word;
}

.micro-media-grid {
  display: grid;
  gap: var(--space-sm);
  margin-top: var(--space-md);
  grid-template-columns: 1fr;
}

.micro-media-grid.count-2,
.micro-media-grid.count-3,
.micro-media-grid.count-4 {
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
}

.micro-media-item {
  margin: 0;
  border-radius: var(--radius-sm);
  overflow: hidden;
  border: 1px solid var(--color-border);
}

.micro-media-item img {
  display: block;
  width: 100%;
  height: auto;
  max-height: 460px;
  object-fit: cover;
}

.micro-card-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-sm);
  margin-top: var(--space-md);
  padding-top: var(--space-sm);
  border-top: 1px solid var(--color-border);
  font-size: var(--size-2);
  color: var(--color-muted);
}

.micro-stats,
.micro-links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-md);
}

.micro-link {
  color: var(--color-accent);
  text-decoration: none;
  font-weight: var(--font-weight-medium);
}

.micro-link:hover {
  text-decoration: underline;
}
</style>
