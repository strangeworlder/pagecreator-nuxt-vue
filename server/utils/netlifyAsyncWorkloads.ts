import type { NetlifyAsyncWorkloadsClient } from "@fedify/netlify";
import { AsyncWorkloadsClient } from "@netlify/async-workloads";

function toOriginOrNull(candidate: string | URL | undefined): string | null {
  if (!candidate) return null;
  if (candidate instanceof URL) return candidate.origin;
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

/**
 * Resolves the site origin used by Netlify Async Workloads, falling back safely
 * outside an active Netlify Functions request context (such as cold starts or builds).
 */
export function resolveNetlifyWorkloadBaseUrl(): string {
  const netlifyGlobal = globalThis as unknown as {
    Netlify?: { context?: { url?: string | URL } | null };
  };
  const runtimeOrigin = toOriginOrNull(netlifyGlobal.Netlify?.context?.url);
  if (runtimeOrigin) return runtimeOrigin;

  if (process.env.CONTEXT && process.env.CONTEXT !== "production") {
    const previewOrigin =
      toOriginOrNull(process.env.DEPLOY_PRIME_URL) ?? toOriginOrNull(process.env.DEPLOY_URL);
    if (previewOrigin) return previewOrigin;
  }

  return (
    toOriginOrNull(process.env.URL) ??
    toOriginOrNull(process.env.DEPLOY_PRIME_URL) ??
    toOriginOrNull(process.env.DEPLOY_URL) ??
    toOriginOrNull(process.env.NUXT_PUBLIC_SITE_URL) ??
    "https://gogam.eu"
  );
}

/**
 * Creates a lazy AsyncWorkloadsClient wrapper so constructing a federation instance
 * at module load time never fails when Netlify.context.url is not yet populated.
 */
export function createLazyAsyncWorkloadsClient(): NetlifyAsyncWorkloadsClient {
  return {
    async send(eventName, options) {
      const client = new AsyncWorkloadsClient({
        baseUrl: resolveNetlifyWorkloadBaseUrl(),
      });
      return client.send(eventName, options);
    },
  };
}
