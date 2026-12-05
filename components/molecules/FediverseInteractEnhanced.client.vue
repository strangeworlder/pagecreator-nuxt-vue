<script setup lang="ts">
import { computed, onMounted, ref } from "vue";

const props = defineProps<{
  targetUri: string;
  handleText?: string;
  label?: string;
}>();

const INSTANCE_STORAGE_KEY = "gogam_fedi_instance";

const isOpen = ref(false);
const copied = ref(false);
const instanceInput = ref("");

onMounted(() => {
  try {
    const saved = localStorage.getItem(INSTANCE_STORAGE_KEY);
    if (saved) instanceInput.value = saved;
  } catch {
    // Ignore storage errors
  }
});

const normalizedDomain = computed(() =>
  instanceInput.value
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .toLowerCase(),
);

const copyTarget = computed(() => props.handleText || props.targetUri);

async function copyValue(): Promise<void> {
  try {
    await navigator.clipboard.writeText(copyTarget.value);
    copied.value = true;
    setTimeout(() => {
      copied.value = false;
    }, 2000);
  } catch {
    // Clipboard blocked
  }
}

function openOnInstance(): void {
  const domain = normalizedDomain.value;
  if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(domain)) return;
  try {
    localStorage.setItem(INSTANCE_STORAGE_KEY, domain);
  } catch {
    // Ignore storage errors
  }
  const authorizeUrl = `https://${domain}/authorize_interaction?uri=${encodeURIComponent(props.targetUri)}`;
  window.open(authorizeUrl, "_blank", "noopener,noreferrer");
}
</script>

<template>
  <div class="fedi-interact">
    <div class="fedi-interact-actions">
      <button type="button" class="fedi-btn" @click="isOpen = !isOpen">
        {{ label || "Avaa tai vastaa omassa Fediverse-palvelimessasi" }}
      </button>
      <button type="button" class="fedi-btn fedi-btn-secondary" @click="copyValue">
        {{ copied ? "Kopioitu!" : handleText ? `Kopioi ${handleText}` : "Kopioi ActivityPub-osoite" }}
      </button>
    </div>

    <form v-if="isOpen" class="fedi-instance-form" @submit.prevent="openOnInstance">
      <label class="fedi-instance-label">
        <span>Kotipalvelimesi osoite (esim. mastodontti.fi tai dice.camp):</span>
        <div class="fedi-instance-row">
          <input
            v-model="instanceInput"
            type="text"
            placeholder="mastodontti.fi"
            class="fedi-instance-input"
            required
          />
          <button type="submit" class="fedi-btn" :disabled="!normalizedDomain">
            Avaa palvelimella →
          </button>
        </div>
      </label>
    </form>
  </div>
</template>

<style scoped>
.fedi-interact {
  margin-top: var(--space-sm);
}

.fedi-interact-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-sm);
}

.fedi-btn {
  appearance: none;
  border: 1px solid var(--color-accent);
  background: var(--color-accent);
  color: #ffffff;
  font-size: var(--size-2);
  padding: 6px 12px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-family: inherit;
  transition: opacity var(--transition-fast);
}

.fedi-btn:hover:not(:disabled) {
  opacity: 0.9;
}

.fedi-btn:disabled {
  opacity: var(--opacity-disabled);
  cursor: not-allowed;
}

.fedi-btn-secondary {
  background: transparent;
  color: var(--color-fg);
  border-color: var(--color-border);
}

.fedi-btn-secondary:hover {
  border-color: var(--color-accent);
}

.fedi-instance-form {
  margin-top: var(--space-sm);
  padding: var(--space-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
}

.fedi-instance-label {
  display: flex;
  flex-direction: column;
  gap: var(--space-xs);
  font-size: var(--size-2);
  color: var(--color-muted);
}

.fedi-instance-row {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-sm);
  margin-top: var(--space-xs);
}

.fedi-instance-input {
  flex: 1 1 200px;
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-fg);
  font-size: var(--size-2);
}
</style>
