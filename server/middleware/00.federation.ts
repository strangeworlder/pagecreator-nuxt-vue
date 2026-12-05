import { defineEventHandler, getRequestHeader, toWebRequest } from "h3";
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

export default defineEventHandler(async (event) => {
  const pathname = (event.path || "/").split("?")[0] || "/";
  const accept = getRequestHeader(event, "accept") || "";

  // Never call toWebRequest() on unrelated routes (such as /api/** POST requests),
  // as it would consume/lock the underlying Netlify ReadableStream request body.
  if (!isFederationCandidate(pathname, accept)) {
    return;
  }

  let notAcceptableResponse: Response | null = null;
  const webRequest = toWebRequest(event);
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
