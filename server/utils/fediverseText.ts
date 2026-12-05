import { marked } from "marked";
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

const DISCARD_CONTENT_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "noscript",
  "template",
  "textarea",
  "title",
  "head",
]);

const VOID_TAGS = new Set(["br"]);

interface SanitizeHtmlOptions {
  allowedTags: ReadonlySet<string>;
  allowedAttributes: Record<string, ReadonlySet<string>>;
  allowedClasses?: Record<string, ReadonlySet<string>>;
  transformAnchor: (attribs: Record<string, string>) => Record<string, string>;
}

const POST_SANITIZE_TAGS = new Set([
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
]);

const INCOMING_SANITIZE_TAGS = new Set(["p", "br", "a", "strong", "b", "em", "i", "code", "span"]);

const COMMON_ALLOWED_ATTRIBUTES: Record<string, ReadonlySet<string>> = {
  a: new Set(["href", "rel", "target", "class"]),
  span: new Set(["class"]),
};

const INCOMING_ALLOWED_CLASSES: Record<string, ReadonlySet<string>> = {
  span: new Set(["h-card", "u-url", "mention", "hashtag", "invisible", "ellipsis"]),
  a: new Set(["u-url", "mention", "hashtag"]),
};

function escapeHtmlText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtmlText(value).replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function escapeTextPreservingEntities(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch === "<") {
      out += "&lt;";
    } else if (ch === ">") {
      out += "&gt;";
    } else if (ch === "&") {
      const rest = value.slice(i);
      if (/^&(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#[0-9]{1,7}|#x[0-9a-fA-F]{1,6});/.test(rest)) {
        out += "&";
      } else {
        out += "&amp;";
      }
    } else {
      out += ch;
    }
  }
  return out;
}

function decodeHtmlEntities(value: string): string {
  const named: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    colon: ":",
    tab: "\t",
    newline: "\n",
  };
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);?/g, (full, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith("#x")) {
      const cp = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    }
    if (lower.startsWith("#")) {
      const cp = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    }
    return named[lower] ?? full;
  });
}

function sanitizeHttpHref(rawHref: string): string | null {
  const decoded = decodeHtmlEntities(rawHref);
  let normalized = "";
  for (let i = 0; i < decoded.length; i++) {
    const code = decoded.charCodeAt(i);
    // Strip ASCII whitespace and control characters that bypass naive protocol checks
    if (code <= 0x20 || code === 0x7f) continue;
    normalized += decoded[i];
  }
  if (!normalized) return null;
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return decoded.trim();
    }
    return null;
  } catch {
    return null;
  }
}

function filterClassTokens(
  tagName: string,
  rawClass: string,
  allowedClasses?: Record<string, ReadonlySet<string>>,
): string | null {
  const tokens = rawClass
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => /^[a-zA-Z0-9_-]+$/.test(t));
  if (tokens.length === 0) return null;

  if (!allowedClasses) {
    return tokens.join(" ");
  }
  const allowSet = allowedClasses[tagName];
  if (!allowSet) return null;
  const filtered = tokens.filter((t) => allowSet.has(t));
  return filtered.length > 0 ? filtered.join(" ") : null;
}

function findTagCloseIndex(input: string, startIndex: number): number {
  let quote: '"' | "'" | null = null;
  for (let i = startIndex; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

function parseTagAttributes(rawAttrSlice: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let i = 0;
  const len = rawAttrSlice.length;

  while (i < len) {
    while (i < len && (rawAttrSlice[i] === "/" || /\s/.test(rawAttrSlice[i] || ""))) i++;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(rawAttrSlice[i] || "")) i++;
    const name = rawAttrSlice.slice(nameStart, i).toLowerCase();
    if (!name || !/^[a-z][a-z0-9:-]*$/.test(name)) {
      i++;
      continue;
    }

    while (i < len && /\s/.test(rawAttrSlice[i] || "")) i++;
    let value = "";
    if (rawAttrSlice[i] === "=") {
      i++;
      while (i < len && /\s/.test(rawAttrSlice[i] || "")) i++;
      const quote = rawAttrSlice[i];
      if (quote === '"' || quote === "'") {
        i++;
        const valStart = i;
        while (i < len && rawAttrSlice[i] !== quote) i++;
        value = rawAttrSlice.slice(valStart, i);
        if (rawAttrSlice[i] === quote) i++;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(rawAttrSlice[i] || "")) i++;
        value = rawAttrSlice.slice(valStart, i);
      }
    }

    if (!(name in attrs)) {
      attrs[name] = value;
    }
  }

  return attrs;
}

function serializeAttributes(attribs: Record<string, string>): string {
  const entries = Object.entries(attribs).filter(([, val]) => val !== undefined);
  if (entries.length === 0) return "";
  return entries.map(([k, v]) => ` ${k}="${escapeHtmlAttribute(v)}"`).join("");
}

function findClosingTagEnd(input: string, fromIndex: number, tagName: string): number {
  const lowerInput = input.toLowerCase();
  const needle = `</${tagName}`;
  let searchIdx = fromIndex;

  while (searchIdx < input.length) {
    const found = lowerInput.indexOf(needle, searchIdx);
    if (found === -1) return input.length;
    const afterName = found + needle.length;
    const nextChar = input[afterName];
    if (nextChar === ">" || (nextChar !== undefined && /\s/.test(nextChar))) {
      const closeBracket = input.indexOf(">", afterName);
      return closeBracket === -1 ? input.length : closeBracket + 1;
    }
    searchIdx = afterName;
  }
  return input.length;
}

function sanitizeAllowlistHtml(input: string, options: SanitizeHtmlOptions): string {
  let out = "";
  const openStack: string[] = [];
  let i = 0;

  while (i < input.length) {
    const nextLt = input.indexOf("<", i);
    if (nextLt === -1) {
      out += escapeTextPreservingEntities(input.slice(i));
      break;
    }
    if (nextLt > i) {
      out += escapeTextPreservingEntities(input.slice(i, nextLt));
    }

    // HTML comment: <!-- ... -->
    if (input.startsWith("<!--", nextLt)) {
      const endComment = input.indexOf("-->", nextLt + 4);
      i = endComment === -1 ? input.length : endComment + 3;
      continue;
    }

    // DOCTYPE / processing instruction: <!...> or <?...>
    const secondChar = input[nextLt + 1];
    if (secondChar === "!" || secondChar === "?") {
      const endDecl = findTagCloseIndex(input, nextLt + 2);
      i = endDecl === -1 ? input.length : endDecl + 1;
      continue;
    }

    const isClosing = secondChar === "/";
    const nameStart = isClosing ? nextLt + 2 : nextLt + 1;
    const nameMatch = input.slice(nameStart).match(/^([a-zA-Z][a-zA-Z0-9:-]*)/);
    if (!nameMatch?.[1]) {
      out += "&lt;";
      i = nextLt + 1;
      continue;
    }

    const rawTagName = nameMatch[1];
    const tag = rawTagName.toLowerCase();
    const afterNameIdx = nameStart + rawTagName.length;
    const afterNameChar = input[afterNameIdx];
    if (
      afterNameChar !== undefined &&
      afterNameChar !== ">" &&
      afterNameChar !== "/" &&
      !/\s/.test(afterNameChar)
    ) {
      out += "&lt;";
      i = nextLt + 1;
      continue;
    }

    const tagCloseIdx = findTagCloseIndex(input, afterNameIdx);
    if (tagCloseIdx === -1) {
      out += "&lt;";
      i = nextLt + 1;
      continue;
    }

    i = tagCloseIdx + 1;

    if (isClosing) {
      if (options.allowedTags.has(tag) && !VOID_TAGS.has(tag)) {
        const stackIdx = openStack.lastIndexOf(tag);
        if (stackIdx !== -1) {
          while (openStack.length > stackIdx) {
            const popped = openStack.pop();
            if (popped) out += `</${popped}>`;
          }
        }
      }
      continue;
    }

    const rawInner = input.slice(afterNameIdx, tagCloseIdx);
    const selfClosing = rawInner.trimEnd().endsWith("/");

    if (DISCARD_CONTENT_TAGS.has(tag)) {
      if (!selfClosing) {
        i = findClosingTagEnd(input, i, tag);
      }
      continue;
    }

    if (!options.allowedTags.has(tag)) {
      continue;
    }

    if (VOID_TAGS.has(tag)) {
      out += `<${tag} />`;
      continue;
    }

    const parsedAttrs = parseTagAttributes(rawInner);
    const allowedAttrSet = options.allowedAttributes[tag];
    let safeAttrs: Record<string, string> = {};

    if (allowedAttrSet) {
      if (tag === "a" && allowedAttrSet.has("href") && parsedAttrs.href !== undefined) {
        const validHref = sanitizeHttpHref(parsedAttrs.href);
        if (validHref) {
          safeAttrs.href = validHref;
        }
      }
      if (allowedAttrSet.has("class") && parsedAttrs.class !== undefined) {
        const safeClass = filterClassTokens(tag, parsedAttrs.class, options.allowedClasses);
        if (safeClass) {
          safeAttrs.class = safeClass;
        }
      }
    }

    if (tag === "a") {
      safeAttrs = options.transformAnchor(safeAttrs);
    }

    out += `<${tag}${serializeAttributes(safeAttrs)}>`;
    if (selfClosing) {
      out += `</${tag}>`;
    } else {
      openStack.push(tag);
    }
  }

  while (openStack.length > 0) {
    const unclosed = openStack.pop();
    if (unclosed) out += `</${unclosed}>`;
  }

  return out;
}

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

  const cleanHtml = sanitizeAllowlistHtml(linkified, {
    allowedTags: POST_SANITIZE_TAGS,
    allowedAttributes: COMMON_ALLOWED_ATTRIBUTES,
    transformAnchor: (attribs) => {
      const isLocalTag = attribs.class?.split(/\s+/).includes("hashtag");
      return {
        ...attribs,
        rel: isLocalTag ? "tag" : "noopener noreferrer",
        ...(isLocalTag ? {} : { target: "_blank" }),
      };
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
  return sanitizeAllowlistHtml(rawHtml, {
    allowedTags: INCOMING_SANITIZE_TAGS,
    allowedAttributes: COMMON_ALLOWED_ATTRIBUTES,
    allowedClasses: INCOMING_ALLOWED_CLASSES,
    transformAnchor: (attribs) => ({
      ...(attribs.href ? { href: attribs.href } : {}),
      ...(attribs.class ? { class: attribs.class } : {}),
      rel: "nofollow ugc noopener noreferrer",
      target: "_blank",
    }),
  }).trim();
}
