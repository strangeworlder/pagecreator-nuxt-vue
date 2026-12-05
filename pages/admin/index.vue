<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import type { PublicActor, PublicPost, PublicReply } from "~/types/fediverse";

useHead({
  title: "Fediverse Hallinta | Gogam Admin",
  meta: [{ name: "robots", content: "noindex, nofollow" }],
});

interface SessionState {
  authenticated: boolean;
  email: string | null;
  configured: boolean;
  missingVars?: string[];
}

interface FollowerItem {
  id: string;
  actorHandle: "petri" | "gogam";
  followerUri: string;
  followerHandle: string | null;
  followerName: string | null;
  createdAt: string;
}

interface BlockItem {
  id: string;
  targetType: "actor" | "domain";
  targetValue: string;
  reason: string | null;
  createdAt: string;
}

interface AdminArticleItem {
  canonicalPath: string;
  title: string;
  lang: "fi" | "en";
  datePublished: string | null;
  federateFlag: boolean;
  federated: boolean;
  suggestedMarkdown: string;
}

interface UploadedMediaDraft {
  blobKey: string;
  url: string;
  mimeType: string;
  width: number;
  height: number;
  altText: string;
}

const { data: sessionData, refresh: refreshSession } = await useFetch<SessionState>(
  "/api/admin/auth/session",
  {
    headers: useRequestHeaders(["cookie"]),
  },
);

onMounted(() => {
  if (!isAuthenticated.value) {
    void refreshSession();
  }
});

const isAuthenticated = computed(() => Boolean(sessionData.value?.authenticated));
const activeTab = ref<"compose" | "inbox" | "articles" | "profiles">("compose");

// Login form state
const loginEmail = ref("");
const loginPassword = ref("");
const loginPending = ref(false);
const loginSentMessage = ref("");
const loginError = ref("");

async function requestMagicLink(): Promise<void> {
  loginPending.value = true;
  loginError.value = "";
  loginSentMessage.value = "";
  try {
    const res = await $fetch<{ message: string }>("/api/admin/auth/request-link", {
      method: "POST",
      body: { email: loginEmail.value, password: loginPassword.value },
    });
    loginSentMessage.value = res.message;
    loginPassword.value = "";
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
    loginError.value = msg || "Kirjautumispyyntö epäonnistui.";
  } finally {
    loginPending.value = false;
  }
}

async function logout(): Promise<void> {
  await $fetch("/api/admin/auth/logout", { method: "POST" });
  await refreshSession();
}

// Dashboard data
const actors = ref<PublicActor[]>([]);
const recentPosts = ref<PublicPost[]>([]);
const followers = ref<{ petri: FollowerItem[]; gogam: FollowerItem[] }>({
  petri: [],
  gogam: [],
});
const inboxReplies = ref<PublicReply[]>([]);
const inboxStatusFilter = ref<"pending" | "approved" | "hidden">("pending");
const articles = ref<AdminArticleItem[]>([]);
const blocks = ref<BlockItem[]>([]);
const statusNotice = ref("");

async function loadDashboardData(): Promise<void> {
  if (!isAuthenticated.value) return;
  const [actorsRes, inboxRes, articlesRes, blocksRes] = await Promise.all([
    $fetch<{
      actors: PublicActor[];
      followers: { petri: FollowerItem[]; gogam: FollowerItem[] };
      posts: PublicPost[];
    }>("/api/admin/actors"),
    $fetch<{ replies: PublicReply[] }>("/api/admin/inbox", {
      query: { status: inboxStatusFilter.value },
    }),
    $fetch<{ articles: AdminArticleItem[] }>("/api/admin/articles"),
    $fetch<{ blocks: BlockItem[] }>("/api/admin/blocks"),
  ]);
  actors.value = actorsRes.actors;
  followers.value = actorsRes.followers;
  recentPosts.value = actorsRes.posts;
  inboxReplies.value = inboxRes.replies;
  articles.value = articlesRes.articles;
  blocks.value = blocksRes.blocks;
}

if (import.meta.client) {
  watch(
    isAuthenticated,
    (authed) => {
      if (authed) void loadDashboardData();
    },
    { immediate: true },
  );
  watch(inboxStatusFilter, async () => {
    if (!isAuthenticated.value) return;
    const res = await $fetch<{ replies: PublicReply[] }>("/api/admin/inbox", {
      query: { status: inboxStatusFilter.value },
    });
    inboxReplies.value = res.replies;
  });
}

// Composer state
const composeActor = ref<"petri" | "gogam">("petri");
const composeLang = ref<"fi" | "en">("fi");
const composeMarkdown = ref("");
const composeCw = ref("");
const composeBoostByPetri = ref(true);
const composeMedia = ref<UploadedMediaDraft[]>([]);
const uploadingMedia = ref(false);
const publishingPost = ref(false);
const charCount = computed(() => composeMarkdown.value.length);

async function handleFileUpload(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const files = input.files;
  if (!files || files.length === 0) return;
  uploadingMedia.value = true;
  statusNotice.value = "";
  try {
    for (const file of Array.from(files)) {
      if (composeMedia.value.length >= 4) break;
      const formData = new FormData();
      formData.append("file", file);
      const uploaded = await $fetch<Omit<UploadedMediaDraft, "altText">>("/api/admin/media", {
        method: "POST",
        body: formData,
      });
      composeMedia.value.push({ ...uploaded, altText: "" });
    }
  } catch (err: unknown) {
    statusNotice.value = err instanceof Error ? err.message : "Kuvan lataus epäonnistui.";
  } finally {
    uploadingMedia.value = false;
    input.value = "";
  }
}

function removeMediaDraft(index: number): void {
  composeMedia.value.splice(index, 1);
}

async function submitPost(): Promise<void> {
  if (!composeMarkdown.value.trim()) return;
  publishingPost.value = true;
  statusNotice.value = "";
  try {
    await $fetch("/api/admin/posts", {
      method: "POST",
      body: {
        actorHandle: composeActor.value,
        contentMarkdown: composeMarkdown.value,
        summaryCw: composeCw.value.trim() || null,
        lang: composeLang.value,
        boostByPetri: composeActor.value === "gogam" ? composeBoostByPetri.value : false,
        media: composeMedia.value,
      },
    });
    composeMarkdown.value = "";
    composeCw.value = "";
    composeMedia.value = [];
    statusNotice.value = "Viesti julkaistu Fediverseen!";
    await loadDashboardData();
  } catch (err: unknown) {
    statusNotice.value = err instanceof Error ? err.message : "Julkaisu epäonnistui.";
  } finally {
    publishingPost.value = false;
  }
}

const redeliveringPostId = ref<string | null>(null);

async function redeliverPost(postId: string): Promise<void> {
  redeliveringPostId.value = postId;
  statusNotice.value = "";
  try {
    const res = await $fetch<{ ok: boolean; followerCount: number }>(
      `/api/admin/posts/${postId}/deliver`,
      { method: "POST" },
    );
    if (res.followerCount === 0) {
      statusNotice.value =
        "Tilillä ei ole vielä tallennettuja seuraajia (0). Seuraa tiliä Mastodonista (tai poista seuranta ja seuraa kerran uudelleen) ja kokeile sitten uudelleen.";
    } else {
      statusNotice.value = `Viesti lähetetty ${res.followerCount} seuraajalle Fediverseen!`;
    }
  } catch (err: unknown) {
    const errData =
      err && typeof err === "object" && "data" in err
        ? (
            err as {
              data?: { userMessage?: string; message?: string; statusMessage?: string };
            }
          ).data
        : undefined;
    statusNotice.value =
      errData?.userMessage ||
      errData?.message ||
      (err instanceof Error ? err.message : "Lähetys epäonnistui.");
  } finally {
    redeliveringPostId.value = null;
  }
}

async function removePost(postId: string): Promise<void> {
  await $fetch(`/api/admin/posts/${postId}`, { method: "DELETE" });
  statusNotice.value = "Viesti poistettu.";
  await loadDashboardData();
}

// Inbox moderation, URL import & inline reply
const activeReplyTargetId = ref<string | null>(null);
const inlineReplyText = ref("");
const inlineReplyActor = ref<"petri" | "gogam">("petri");
const inlineReplyLang = ref<"fi" | "en">("fi");
const importReplyUrl = ref("");
const importingReply = ref(false);

function resolvePostHandle(postId: string): "petri" | "gogam" {
  return recentPosts.value.find((p) => p.id === postId)?.actorHandle ?? "petri";
}

async function importReplyByUrl(): Promise<void> {
  const url = importReplyUrl.value.trim();
  if (!url) return;
  importingReply.value = true;
  statusNotice.value = "";
  try {
    await $fetch("/api/admin/inbox/import", {
      method: "POST",
      body: { url },
    });
    importReplyUrl.value = "";
    inboxStatusFilter.value = "approved";
    statusNotice.value = "Vastaus tuotu ja hyväksytty sivustolle!";
    await loadDashboardData();
  } catch (err: unknown) {
    const errData =
      err && typeof err === "object" && "data" in err
        ? (
            err as {
              data?: { userMessage?: string; message?: string; statusMessage?: string };
            }
          ).data
        : undefined;
    statusNotice.value =
      errData?.userMessage ||
      errData?.message ||
      (err instanceof Error ? err.message : "Vastauksen tuonti epäonnistui.");
  } finally {
    importingReply.value = false;
  }
}

async function moderateReply(
  replyId: string,
  action: "approve" | "hide" | "trust" | "block-actor" | "block-domain",
): Promise<void> {
  await $fetch(`/api/admin/replies/${replyId}`, {
    method: "PATCH",
    body: { action },
  });
  statusNotice.value = "Moderointitoiminto suoritettu.";
  await loadDashboardData();
}

async function sendInlineReply(replyId: string): Promise<void> {
  if (!inlineReplyText.value.trim()) return;
  await $fetch(`/api/admin/replies/${replyId}/reply`, {
    method: "POST",
    body: {
      actorHandle: inlineReplyActor.value,
      contentMarkdown: inlineReplyText.value,
      lang: inlineReplyLang.value,
    },
  });
  activeReplyTargetId.value = null;
  inlineReplyText.value = "";
  statusNotice.value = "Vastaus lähetetty Fediverseen!";
  await loadDashboardData();
}

// Article federation preview
const selectedArticle = ref<AdminArticleItem | null>(null);
const articleMarkdownDraft = ref("");
const articleBoostByPetri = ref(true);

function openArticleFederate(item: AdminArticleItem): void {
  selectedArticle.value = item;
  articleMarkdownDraft.value = item.suggestedMarkdown;
  articleBoostByPetri.value = true;
}

async function confirmFederateArticle(): Promise<void> {
  if (!selectedArticle.value) return;
  await $fetch("/api/admin/articles/federate", {
    method: "POST",
    body: {
      articlePath: selectedArticle.value.canonicalPath,
      customMarkdown: articleMarkdownDraft.value,
      boostByPetri: articleBoostByPetri.value,
    },
  });
  selectedArticle.value = null;
  statusNotice.value = "Artikkeli julkaistu @gogam@gogam.eu -tilille!";
  await loadDashboardData();
}

// Actor profile editing & blocks
async function saveActorProfile(actor: PublicActor): Promise<void> {
  await $fetch("/api/admin/actors", {
    method: "PUT",
    body: actor,
  });
  statusNotice.value = `Profiili @${actor.handle}@gogam.eu päivitetty.`;
  await loadDashboardData();
}

const newBlockType = ref<"actor" | "domain">("domain");
const newBlockValue = ref("");
const newBlockReason = ref("");

async function addManualBlock(): Promise<void> {
  if (!newBlockValue.value.trim()) return;
  await $fetch("/api/admin/blocks", {
    method: "POST",
    body: {
      targetType: newBlockType.value,
      targetValue: newBlockValue.value.trim(),
      reason: newBlockReason.value.trim() || null,
    },
  });
  newBlockValue.value = "";
  newBlockReason.value = "";
  await loadDashboardData();
}

async function deleteBlock(id: string): Promise<void> {
  await $fetch(`/api/admin/blocks/${id}`, { method: "DELETE" });
  await loadDashboardData();
}
</script>

<template>
  <div class="admin-page">
    <header class="admin-header">
      <div>
        <h1>Gogam Fediverse – Hallinta</h1>
        <p class="admin-sub">
          <NuxtLink to="/@petri">@petri@gogam.eu</NuxtLink> &middot;
          <NuxtLink to="/@gogam">@gogam@gogam.eu</NuxtLink>
        </p>
      </div>
      <button v-if="isAuthenticated" type="button" class="btn-secondary" @click="logout">
        Kirjaudu ulos
      </button>
    </header>

    <!-- Login View -->
    <BasePanel v-if="!isAuthenticated" as="main" class="login-panel">
      <h2>Kirjaudu hallintanäkymään</h2>
      <p class="muted">
        Syötä sähköpostisi ja salasanasi. Palvelin lähettää sinulle 10 minuuttia voimassa olevan kertakäyttöisen kirjautumislinkin.
      </p>

      <p v-if="sessionData && !sessionData.configured" class="notice-warn">
        Huom: palvelinympäristöstä puuttuu
        <code v-if="sessionData.missingVars?.length">{{ sessionData.missingVars.join(", ") }}</code>
        <template v-else>
          <code>NUXT_ADMIN_EMAIL</code>, <code>NUXT_ADMIN_PASSWORD</code>,
          <code>NUXT_SESSION_SECRET</code> tai <code>RESEND_API_KEY</code>
        </template>
        . Varmista Netlifyn Environment variables -asetuksissa, että muuttujilla on
        <strong>Functions</strong>-scope päällä.
      </p>

      <form class="login-form" @submit.prevent="requestMagicLink">
        <label class="field">
          <span>Sähköposti</span>
          <input v-model="loginEmail" type="email" required autocomplete="email" class="input" />
        </label>
        <label class="field">
          <span>Salasana</span>
          <input
            v-model="loginPassword"
            type="password"
            required
            autocomplete="current-password"
            class="input"
          />
        </label>
        <button type="submit" class="btn-primary" :disabled="loginPending">
          {{ loginPending ? "Lähetetään..." : "Lähetä kertakäyttölinkki sähköpostiin" }}
        </button>
      </form>

      <p v-if="loginSentMessage" class="notice-ok">{{ loginSentMessage }}</p>
      <p v-if="loginError" class="notice-err">{{ loginError }}</p>
    </BasePanel>

    <!-- Authenticated Dashboard -->
    <main v-else>
      <p v-if="statusNotice" class="notice-ok">{{ statusNotice }}</p>

      <nav class="admin-tabs" aria-label="Hallinnan osiot">
        <button
          type="button"
          class="tab-btn"
          :class="{ active: activeTab === 'compose' }"
          @click="activeTab = 'compose'"
        >
          Julkaise
        </button>
        <button
          type="button"
          class="tab-btn"
          :class="{ active: activeTab === 'inbox' }"
          @click="activeTab = 'inbox'"
        >
          Saapuneet ({{ inboxReplies.length }})
        </button>
        <button
          type="button"
          class="tab-btn"
          :class="{ active: activeTab === 'articles' }"
          @click="activeTab = 'articles'"
        >
          Artikkelit
        </button>
        <button
          type="button"
          class="tab-btn"
          :class="{ active: activeTab === 'profiles' }"
          @click="activeTab = 'profiles'"
        >
          Profiilit & Estot
        </button>
      </nav>

      <!-- TAB 1: COMPOSE -->
      <section v-if="activeTab === 'compose'" class="tab-section">
        <BasePanel class="panel-box">
          <h2>Uusi mikroblogimerkintä</h2>
          <form class="compose-form" @submit.prevent="submitPost">
            <div class="row-2">
              <label class="field">
                <span>Lähettäjätili</span>
                <select v-model="composeActor" class="input">
                  <option value="petri">@petri@gogam.eu (Henkilö)</option>
                  <option value="gogam">@gogam@gogam.eu (Gogam)</option>
                </select>
              </label>
              <label class="field">
                <span>Viestin kieli</span>
                <select v-model="composeLang" class="input">
                  <option value="fi">Suomi (fi)</option>
                  <option value="en">English (en)</option>
                </select>
              </label>
            </div>

            <label class="field">
              <span>Sisältövaroitus / CW (valinnainen)</span>
              <input
                v-model="composeCw"
                type="text"
                placeholder="Esim. Eevenkoto-seikkailuspoileri"
                class="input"
              />
            </label>

            <label class="field">
              <div class="field-head">
                <span>Viesti (Markdown, #tagit ja @tunnus@instanssi -maininnat tuettu)</span>
                <span class="char-meter" :class="{ warn: charCount > 500 }">{{ charCount }} / 500</span>
              </div>
              <textarea
                v-model="composeMarkdown"
                rows="5"
                required
                placeholder="Kirjoita päivitys..."
                class="input textarea"
              />
            </label>

            <div v-if="composeActor === 'gogam'" class="checkbox-row">
              <label>
                <input v-model="composeBoostByPetri" type="checkbox" />
                Jaa (boost) tämä viesti automaattisesti myös @petri@gogam.eu -tilillä
              </label>
            </div>

            <div class="media-upload-box">
              <label class="field">
                <span>Kuvaliitteet (enintään 4 kuvaa)</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  multiple
                  :disabled="uploadingMedia || composeMedia.length >= 4"
                  @change="handleFileUpload"
                />
              </label>

              <div v-if="composeMedia.length > 0" class="media-drafts">
                <div v-for="(item, idx) in composeMedia" :key="item.blobKey" class="media-draft-item">
                  <img :src="item.url" :alt="item.altText || 'Esikatselu'" class="draft-thumb" />
                  <input
                    v-model="item.altText"
                    type="text"
                    placeholder="Kuvan alt-teksti saavutettavuutta varten..."
                    class="input"
                  />
                  <button type="button" class="btn-danger-sm" @click="removeMediaDraft(idx)">
                    Poista
                  </button>
                </div>
              </div>
            </div>

            <button type="submit" class="btn-primary" :disabled="publishingPost || uploadingMedia">
              {{ publishingPost ? "Julkaistaan..." : "Julkaise Fediverseen" }}
            </button>
          </form>
        </BasePanel>

        <BasePanel class="panel-box">
          <h3>Viimeisimmät julkaisut</h3>
          <ul class="admin-list">
            <li v-for="post in recentPosts" :key="post.id" class="admin-list-item">
              <div>
                <strong>@{{ post.actorHandle }}</strong> &middot;
                <span>{{ new Date(post.publishedAt).toLocaleString('fi-FI') }}</span>
                <p class="snippet">{{ post.contentMarkdown.slice(0, 140) }}</p>
              </div>
              <div class="item-actions">
                <NuxtLink :to="`/@${post.actorHandle}/${post.id}`" class="link-btn">Avaa</NuxtLink>
                <button
                  type="button"
                  class="btn-primary-sm"
                  :disabled="redeliveringPostId === post.id"
                  @click="redeliverPost(post.id)"
                >
                  {{ redeliveringPostId === post.id ? "Lähetetään..." : "Lähetä seuraajille" }}
                </button>
                <button type="button" class="btn-danger-sm" @click="removePost(post.id)">
                  Poista
                </button>
              </div>
            </li>
          </ul>
        </BasePanel>
      </section>

      <!-- TAB 2: INBOX -->
      <section v-if="activeTab === 'inbox'" class="tab-section">
        <BasePanel class="panel-box">
          <h3>Tuo vastaus URL-osoitteella</h3>
          <p class="muted">
            Jos vastaus jäi saapumatta (esim. ennen korjausta lähetetty vastaus), liitä Mastodon-vastauksen suora osoite alle tuodaksesi ja hyväksyäksesi sen heti.
          </p>
          <form class="import-reply-row" @submit.prevent="importReplyByUrl">
            <input
              v-model="importReplyUrl"
              type="url"
              required
              placeholder="https://mastodon.social/@tunnus/1234567890"
              class="input import-reply-input"
            />
            <button type="submit" class="btn-primary" :disabled="importingReply">
              {{ importingReply ? "Tuodaan..." : "Tuo ja hyväksy vastaus" }}
            </button>
          </form>
        </BasePanel>

        <div class="inbox-filters">
          <button
            type="button"
            class="tab-btn"
            :class="{ active: inboxStatusFilter === 'pending' }"
            @click="inboxStatusFilter = 'pending'"
          >
            Odottaa hyväksyntää
          </button>
          <button
            type="button"
            class="tab-btn"
            :class="{ active: inboxStatusFilter === 'approved' }"
            @click="inboxStatusFilter = 'approved'"
          >
            Näytetään sivustolla
          </button>
          <button
            type="button"
            class="tab-btn"
            :class="{ active: inboxStatusFilter === 'hidden' }"
            @click="inboxStatusFilter = 'hidden'"
          >
            Piilotetut
          </button>
        </div>

        <BasePanel v-if="inboxReplies.length === 0" class="panel-box">
          <p class="muted">Ei viestejä tässä suodattimessa.</p>
        </BasePanel>

        <BasePanel v-for="reply in inboxReplies" :key="reply.id" class="panel-box">
          <div class="reply-meta-bar">
            <strong>{{ reply.authorName }}</strong>
            <code>{{ reply.authorHandle }}</code>
            <span class="muted">{{ new Date(reply.publishedAt).toLocaleString('fi-FI') }}</span>
            <NuxtLink :to="`/@${resolvePostHandle(reply.rootPostId)}/${reply.rootPostId}`" class="link-btn">
              Ketjuun →
            </NuxtLink>
          </div>
          <!-- eslint-disable-next-line vue/no-v-html -->
          <div class="reply-html" v-html="reply.contentHtml" />

          <div class="item-actions">
            <button
              type="button"
              class="btn-secondary"
              @click="activeReplyTargetId = activeReplyTargetId === reply.id ? null : reply.id"
            >
              Vastaa
            </button>
            <button
              v-if="reply.status !== 'approved'"
              type="button"
              class="btn-primary-sm"
              @click="moderateReply(reply.id, 'approve')"
            >
              Näytä sivustolla
            </button>
            <button
              v-if="reply.status !== 'hidden'"
              type="button"
              class="btn-secondary"
              @click="moderateReply(reply.id, 'hide')"
            >
              Piilota
            </button>
            <button
              type="button"
              class="btn-secondary"
              @click="moderateReply(reply.id, 'trust')"
            >
              Merkitse luotetuksi
            </button>
            <button
              type="button"
              class="btn-danger-sm"
              @click="moderateReply(reply.id, 'block-actor')"
            >
              Estä tili
            </button>
            <button
              type="button"
              class="btn-danger-sm"
              @click="moderateReply(reply.id, 'block-domain')"
            >
              Estä instanssi
            </button>
          </div>

          <form
            v-if="activeReplyTargetId === reply.id"
            class="inline-reply-form"
            @submit.prevent="sendInlineReply(reply.id)"
          >
            <div class="row-2">
              <select v-model="inlineReplyActor" class="input">
                <option value="petri">@petri@gogam.eu</option>
                <option value="gogam">@gogam@gogam.eu</option>
              </select>
              <select v-model="inlineReplyLang" class="input">
                <option value="fi">Suomi</option>
                <option value="en">English</option>
              </select>
            </div>
            <textarea
              v-model="inlineReplyText"
              rows="3"
              required
              placeholder="Kirjoita vastaus..."
              class="input textarea"
            />
            <button type="submit" class="btn-primary">Lähetä vastaus</button>
          </form>
        </BasePanel>
      </section>

      <!-- TAB 3: ARTICLES -->
      <section v-if="activeTab === 'articles'" class="tab-section">
        <BasePanel v-if="selectedArticle" class="panel-box">
          <h3>Lähetä artikkeli @gogam@gogam.eu -tilillä: {{ selectedArticle.title }}</h3>
          <textarea v-model="articleMarkdownDraft" rows="6" class="input textarea" />
          <label class="checkbox-row">
            <input v-model="articleBoostByPetri" type="checkbox" />
            Jaa (boost) myös @petri@gogam.eu -tilillä
          </label>
          <div class="item-actions">
            <button type="button" class="btn-primary" @click="confirmFederateArticle">
              Julkaise Fediverseen nyt
            </button>
            <button type="button" class="btn-secondary" @click="selectedArticle = null">
              Peruuta
            </button>
          </div>
        </BasePanel>

        <BasePanel class="panel-box">
          <h2>Sivuston artikkelit ja uutiset</h2>
          <ul class="admin-list">
            <li v-for="art in articles" :key="art.canonicalPath" class="admin-list-item">
              <div>
                <strong>{{ art.title }}</strong>
                <div class="muted">
                  {{ art.canonicalPath }} &middot; {{ art.lang.toUpperCase() }}
                  <span v-if="art.federateFlag"> &middot; [federate: true]</span>
                </div>
              </div>
              <div class="item-actions">
                <span v-if="art.federated" class="badge-ok">Jaettu Fediverseen</span>
                <button
                  v-else
                  type="button"
                  class="btn-primary-sm"
                  @click="openArticleFederate(art)"
                >
                  Esikatsele & jaa @gogam
                </button>
              </div>
            </li>
          </ul>
        </BasePanel>
      </section>

      <!-- TAB 4: PROFILES & BLOCKS -->
      <section v-if="activeTab === 'profiles'" class="tab-section">
        <BasePanel v-for="act in actors" :key="act.handle" class="panel-box">
          <h3>Profiili @{{ act.handle }}@gogam.eu</h3>
          <form class="compose-form" @submit.prevent="saveActorProfile(act)">
            <label class="field">
              <span>Näyttönimi</span>
              <input v-model="act.displayName" type="text" required class="input" />
            </label>
            <label class="field">
              <span>Kuvaus (Suomi)</span>
              <textarea v-model="act.summaryFi" rows="2" class="input textarea" />
            </label>
            <label class="field">
              <span>Description (English)</span>
              <textarea v-model="act.summaryEn" rows="2" class="input textarea" />
            </label>
            <label class="field">
              <span>Avatar URL</span>
              <input v-model="act.avatarUrl" type="text" required class="input" />
            </label>
            <button type="submit" class="btn-primary">Tallenna profiili</button>
          </form>

          <h4>Seuraajat ({{ followers[act.handle].length }})</h4>
          <ul v-if="followers[act.handle].length > 0" class="admin-list">
            <li v-for="f in followers[act.handle]" :key="f.id" class="admin-list-item">
              <span>{{ f.followerName || f.followerHandle || f.followerUri }}</span>
              <code class="muted">{{ f.followerHandle || f.followerUri }}</code>
            </li>
          </ul>
          <p v-else class="muted">Ei vielä seuraajia.</p>
        </BasePanel>

        <BasePanel class="panel-box">
          <h3>Estolista (tilit ja instanssit)</h3>
          <form class="row-3" @submit.prevent="addManualBlock">
            <select v-model="newBlockType" class="input">
              <option value="domain">Instanssi (domain)</option>
              <option value="actor">Tili (URI)</option>
            </select>
            <input
              v-model="newBlockValue"
              type="text"
              placeholder="esim. spam.example"
              class="input"
              required
            />
            <button type="submit" class="btn-danger-sm">Lisää esto</button>
          </form>

          <ul v-if="blocks.length > 0" class="admin-list">
            <li v-for="blk in blocks" :key="blk.id" class="admin-list-item">
              <div>
                <strong>[{{ blk.targetType }}]</strong> <code>{{ blk.targetValue }}</code>
                <span v-if="blk.reason" class="muted"> &mdash; {{ blk.reason }}</span>
              </div>
              <button type="button" class="btn-secondary" @click="deleteBlock(blk.id)">
                Poista esto
              </button>
            </li>
          </ul>
          <p v-else class="muted">Estolista on tyhjä.</p>
        </BasePanel>
      </section>
    </main>
  </div>
</template>

<style scoped>
.admin-page {
  max-width: 920px;
  margin: 0 auto;
  padding: var(--space-lg) var(--space-md) var(--space-2xl);
}

.admin-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-md);
  border-bottom: 1px solid var(--color-border);
  padding-bottom: var(--space-md);
  margin-bottom: var(--space-lg);
}

.admin-header h1 {
  margin: 0;
  font-size: var(--h2-font-size);
}

.admin-sub {
  margin: var(--space-xs) 0 0 0;
  font-size: var(--size-2);
}

.admin-sub a {
  color: var(--color-accent);
}

.login-panel,
.panel-box {
  border: 1px solid var(--color-border);
  margin-bottom: var(--space-lg);
}

.login-form,
.compose-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-md);
}

.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  font-size: var(--size-2);
}

.field-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.char-meter {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.char-meter.warn {
  color: var(--color-warning);
}

.input {
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-fg);
  font-family: inherit;
  font-size: var(--size-2);
}

.textarea {
  resize: vertical;
}

.row-2 {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: var(--space-md);
}

.row-3 {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-sm);
  margin-bottom: var(--space-md);
}

.import-reply-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-sm);
  align-items: center;
}

.import-reply-input {
  flex: 1 1 280px;
}

.checkbox-row {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
  font-size: var(--size-2);
  margin: var(--space-xs) 0;
}

.admin-tabs,
.inbox-filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
  margin-bottom: var(--space-lg);
}

.tab-btn {
  appearance: none;
  border: 1px solid var(--color-border);
  background: transparent;
  color: var(--color-fg);
  padding: 6px 14px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: var(--size-2);
}

.tab-btn.active {
  background: var(--color-accent);
  border-color: var(--color-accent);
  color: #ffffff;
}

.btn-primary,
.btn-primary-sm,
.btn-secondary,
.btn-danger-sm,
.link-btn {
  appearance: none;
  border-radius: var(--radius-sm);
  padding: 8px 14px;
  font-size: var(--size-2);
  cursor: pointer;
  text-decoration: none;
  display: inline-block;
}

.btn-primary,
.btn-primary-sm {
  border: 1px solid var(--color-accent);
  background: var(--color-accent);
  color: #ffffff;
}

.btn-primary-sm,
.btn-danger-sm {
  padding: 4px 10px;
}

.btn-secondary {
  border: 1px solid var(--color-border);
  background: var(--color-bg);
  color: var(--color-fg);
}

.btn-danger-sm {
  border: 1px solid var(--color-caution);
  background: transparent;
  color: var(--color-caution);
}

.link-btn {
  color: var(--color-accent);
  padding: 4px 6px;
}

.media-drafts {
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  margin-top: var(--space-sm);
}

.media-draft-item {
  display: flex;
  align-items: center;
  gap: var(--space-sm);
}

.draft-thumb {
  width: 56px;
  height: 56px;
  object-fit: cover;
  border-radius: var(--radius-sm);
}

.admin-list {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
}

.admin-list-item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-sm);
  padding: var(--space-sm) 0;
  border-bottom: 1px solid var(--color-border);
}

.snippet {
  margin: var(--space-xs) 0 0 0;
  font-size: var(--size-2);
  color: var(--color-muted);
}

.item-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-xs);
  align-items: center;
}

.reply-meta-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-sm);
  margin-bottom: var(--space-xs);
}

.reply-html {
  margin: var(--space-sm) 0;
}

.inline-reply-form {
  margin-top: var(--space-md);
  display: flex;
  flex-direction: column;
  gap: var(--space-sm);
  padding-top: var(--space-sm);
  border-top: 1px solid var(--color-border);
}

.badge-ok {
  color: var(--color-tip);
  font-size: var(--size-2);
  font-weight: var(--font-weight-medium);
}

.muted {
  color: var(--color-muted);
  font-size: var(--size-2);
}

.notice-ok {
  color: var(--color-tip);
  background: var(--color-tip-bg);
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-sm);
  margin-bottom: var(--space-md);
}

.notice-err {
  color: var(--color-caution);
  background: var(--color-caution-bg);
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-sm);
  margin-top: var(--space-md);
}

.notice-warn {
  color: var(--color-warning);
  background: var(--color-warning-bg);
  padding: var(--space-sm) var(--space-md);
  border-radius: var(--radius-sm);
  margin-bottom: var(--space-md);
}
</style>
