import { marked } from "marked";
import sanitizeHtml from "sanitize-html";
import type { ActorHandle } from "./fediverseStore";

export interface ParsedMentionToken {
  raw: string;
  username: string;
  domain: string;
  handle: string;
}

export interface RenderedPostText {
  html: string;
  tags: string[];
  rawMentions: ParsedMentionToken[];
}

const HASHTAG_REGEX = /(^|[\s(>])#([\p{L}\p{N}_]{2,64})/gu;
const MENTION_REGEX = /(^|[\s(>])@([a-zA-Z0-9_.-]+)@([a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;

export function extractHashtags(markdown: string): string[] {
  const seen = new Set<string>();
  const stripped = markdown.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
  for (const match of stripped.matchAll(HASHTAG_REGEX)) {
    const tag = match[2];
    if (tag && !/^\d+$/.test(tag)) {
      seen.add(tag);
    }
  }
  return Array.from(seen);
}

export function extractMentionTokens(markdown: string): ParsedMentionToken[] {
  const seen = new Set<string>();
  const results: ParsedMentionToken[] = [];
  const stripped = markdown.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
  for (const match of stripped.matchAll(MENTION_REGEX)) {
    const username = match[2];
    const domain = match[3]?.toLowerCase();
    if (!username || !domain) continue;
    const handle = `@${username}@${domain}`;
    const key = handle.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({
      raw: handle,
      username,
      domain,
      handle,
    });
  }
  return results;
}

function linkifyInlineTokens(
  text: string,
  siteUrl: string,
  actorHandle: ActorHandle,
  resolvedMentions: Map<string, { url: string; handle: string }>,
): string {
  const baseUrl = siteUrl.replace(/\/$/, "");
  let output = text.replace(
    MENTION_REGEX,
    (full, prefix: string, username: string, domain: string) => {
      const handle = `@${username}@${domain.toLowerCase()}`;
      const resolved = resolvedMentions.get(handle.toLowerCase());
      if (!resolved) return full;
      const escapedHref = escapeHtmlAttribute(resolved.url);
      return `${prefix}<span class="h-card"><a href="${escapedHref}" class="u-url mention" rel="noopener noreferrer" target="_blank">@<span>${escapeHtmlText(username)}</span></a></span>`;
    },
  );

  output = output.replace(HASHTAG_REGEX, (_full, prefix: string, tag: string) => {
    const tagUrl = `${baseUrl}/@${actorHandle}?tag=${encodeURIComponent(tag)}`;
    return `${prefix}<a href="${escapeHtmlAttribute(tagUrl)}" class="mention hashtag" rel="tag">#<span>${escapeHtmlText(tag)}</span></a>`;
  });

  return output;
}

function escapeHtmlText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtmlText(value).replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export async function renderPostMarkdown(
  markdown: string,
  siteUrl: string,
  actorHandle: ActorHandle,
  resolvedMentions: Map<string, { url: string; handle: string }> = new Map(),
): Promise<RenderedPostText> {
  const tags = extractHashtags(markdown);
  const rawMentions = extractMentionTokens(markdown);

  // Protect @user@domain mentions outside code spans from marked's GFM mailto autolinker
  const protectedMentions: Array<{
    placeholder: string;
    prefix: string;
    handle: string;
    username: string;
  }> = [];
  const markdownSegments = markdown.split(/(```[\s\S]*?```|`[^`]*`)/g);
  const shieldedMarkdown = markdownSegments
    .map((segment, idx) => {
      if (idx % 2 === 1) return segment;
      return segment.replace(
        MENTION_REGEX,
        (_full, prefix: string, username: string, domain: string) => {
          const handle = `@${username}@${domain.toLowerCase()}`;
          const placeholder = `GOGAMFEDIMENTION${protectedMentions.length}END`;
          protectedMentions.push({ placeholder, prefix, handle, username });
          return `${prefix}${placeholder}`;
        },
      );
    })
    .join("");

  const rawHtml = await marked.parse(shieldedMarkdown, {
    gfm: true,
    breaks: true,
  });

  // Render hashtags only outside <a>/<pre>/<code>/HTML tags
  const segments = rawHtml.split(
    /(<a\b[^>]*>[\s\S]*?<\/a>|<pre\b[^>]*>[\s\S]*?<\/pre>|<code\b[^>]*>[\s\S]*?<\/code>|<[^>]+>)/gi,
  );
  const linkified = segments
    .map((segment, index) => {
      if (index % 2 === 1) return segment;
      let out = linkifyInlineTokens(segment, siteUrl, actorHandle, resolvedMentions);
      for (const m of protectedMentions) {
        const resolved = resolvedMentions.get(m.handle.toLowerCase());
        const replacement = resolved
          ? `<span class="h-card"><a href="${escapeHtmlAttribute(resolved.url)}" class="u-url mention" rel="noopener noreferrer" target="_blank">@<span>${escapeHtmlText(m.username)}</span></a></span>`
          : escapeHtmlText(m.handle);
        out = out.replaceAll(m.placeholder, replacement);
      }
      return out;
    })
    .join("");

  const cleanHtml = sanitizeHtml(linkified, {
    allowedTags: [
      "p",
      "br",
      "a",
      "strong",
      "b",
      "em",
      "i",
      "code",
      "pre",
      "blockquote",
      "ul",
      "ol",
      "li",
      "span",
    ],
    allowedAttributes: {
      a: ["href", "rel", "target", "class"],
      span: ["class"],
    },
    allowedSchemes: ["http", "https"],
    transformTags: {
      a: (_tagName, attribs) => {
        const href = attribs.href || "";
        const isLocalTag = attribs.class?.includes("hashtag");
        return {
          tagName: "a",
          attribs: {
            ...attribs,
            href,
            rel: isLocalTag ? "tag" : "noopener noreferrer",
            ...(isLocalTag ? {} : { target: "_blank" }),
          },
        };
      },
    },
  });

  return {
    html: cleanHtml.trim(),
    tags,
    rawMentions,
  };
}

/**
 * Strict sanitizer for incoming remote ActivityPub Note HTML.
 * Strips all scripts, images, iframes, styles, SVGs, and unsafe attributes.
 */
export function sanitizeIncomingHtml(rawHtml: string): string {
  return sanitizeHtml(rawHtml, {
    allowedTags: ["p", "br", "a", "strong", "b", "em", "i", "code", "span"],
    allowedAttributes: {
      a: ["href", "rel", "target", "class"],
      span: ["class"],
    },
    allowedClasses: {
      span: ["h-card", "u-url", "mention", "hashtag", "invisible", "ellipsis"],
      a: ["u-url", "mention", "hashtag"],
    },
    allowedSchemes: ["http", "https"],
    disallowedTagsMode: "discard",
    transformTags: {
      a: (_tagName, attribs) => ({
        tagName: "a",
        attribs: {
          href: attribs.href || "",
          ...(attribs.class ? { class: attribs.class } : {}),
          rel: "nofollow ugc noopener noreferrer",
          target: "_blank",
        },
      }),
    },
  }).trim();
}
