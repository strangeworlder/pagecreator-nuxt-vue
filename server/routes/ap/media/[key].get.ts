import { createError, defineEventHandler, getRouterParam, send, setHeader } from "h3";
import { readMediaBlob } from "../../../utils/mediaStorage";

export default defineEventHandler(async (event) => {
  const key = getRouterParam(event, "key");
  if (!key) {
    throw createError({ statusCode: 400, statusMessage: "Missing media key" });
  }

  const media = await readMediaBlob(key);
  if (!media) {
    throw createError({ statusCode: 404, statusMessage: "Media not found" });
  }

  setHeader(event, "Content-Type", media.mimeType);
  setHeader(event, "Cache-Control", "public, max-age=31536000, immutable");
  return send(event, Buffer.from(media.data));
});
