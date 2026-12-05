import { type H3Event, defineEventHandler, getRequestHeader, toWebRequest } from "h3";
import { federation } from "../federation";

const DUMMY_NOT_FOUND_RESPONSE = new Response("", { status: 404 });
const NOT_ACCEPTABLE_BODY = "Not acceptable";

function isFederationCandidate(pathname: string, acceptHeader: string): boolean {
  if ((pathname === "/ap" || pathname.startsWith("/ap/")) && !pathname.startsWith("/ap/media/")) {
    return true;
  }
  if (pathname.startsWith("/.well-known/")) {
    return true;
  }
  if (pathname.startsWith("/@petri") || pathname.startsWith("/@gogam")) {
    const lowerAccept = acceptHeader.toLowerCase();
    return (
      lowerAccept.includes("application/activity+json") ||
      lowerAccept.includes("application/ld+json") ||
      lowerAccept.includes("application/jrd+json")
    );
  }
  return false;
}

function buildFederationRequest(event: H3Event, pathname: string): Request {
  const rawReq = toWebRequest(event);
  const url = new URL(rawReq.url);
  const xfProto = getRequestHeader(event, "x-forwarded-proto")?.split(",")[0]?.trim();
  const xfHost = getRequestHeader(event, "x-forwarded-host")?.split(",")[0]?.trim();
  if (xfProto === "https" || xfProto === "http") url.protocol = `${xfProto}:`;
  if (xfHost) url.host = xfHost;

  const actorAlias = pathname.match(/^\/@(petri|gogam)\/?$/i);
  if (actorAlias?.[1]) {
    url.pathname = `/ap/users/${actorAlias[1].toLowerCase()}`;
  } else {
    const postAlias = pathname.match(/^\/@(?:petri|gogam)\/([a-zA-Z0-9_-]+)\/?$/i);
    if (postAlias?.[1]) {
      url.pathname = `/ap/posts/${postAlias[1]}`;
    }
  }

  if (url.href === rawReq.url) return rawReq;
  const init: RequestInit & { duplex?: "half" } =
    rawReq.method !== "GET" && rawReq.method !== "HEAD" ? { duplex: "half" } : {};
  return new Request(url.href, new Request(rawReq, init));
}

export default defineEventHandler(async (event) => {
  const pathname = (event.path || "/").split("?")[0] || "/";
  const accept = getRequestHeader(event, "accept") || "";

  // Never call toWebRequest() on unrelated routes (such as /api/** POST requests),
  // as it would consume/lock the underlying Netlify ReadableStream request body.
  if (!isFederationCandidate(pathname, accept)) {
    return;
  }

  let notAcceptableResponse: Response | null = null;
  const webRequest = buildFederationRequest(event, pathname);
  const response = await federation.fetch(webRequest, {
    contextData: undefined,
    onNotFound: () => DUMMY_NOT_FOUND_RESPONSE,
    onNotAcceptable: () => {
      notAcceptableResponse = new Response(NOT_ACCEPTABLE_BODY, {
        status: 406,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          Vary: "Accept",
        },
      });
      return notAcceptableResponse;
    },
  });

  if (response === DUMMY_NOT_FOUND_RESPONSE) {
    return;
  }

  if (notAcceptableResponse && response === notAcceptableResponse) {
    if (pathname.startsWith("/@") && accept.toLowerCase().includes("text/html")) {
      return;
    }
    return response;
  }

  return response;
});
