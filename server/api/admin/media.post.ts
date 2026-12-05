import crypto from "node:crypto";
import { createError, defineEventHandler, readMultipartFormData } from "h3";
import sharp from "sharp";
import { requireAdminSession } from "../../utils/adminAuth";
import { saveMediaBlob } from "../../utils/mediaStorage";

const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 MB
const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function extensionForMime(mime: string): string {
  switch (mime) {
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    default:
      return "jpg";
  }
}

export default defineEventHandler(async (event) => {
  requireAdminSession(event);

  const form = await readMultipartFormData(event);
  if (!form || form.length === 0) {
    throw createError({ statusCode: 400, statusMessage: "No file uploaded" });
  }

  const filePart = form.find((part) => part.name === "file" && part.data);
  if (!filePart || !filePart.data) {
    throw createError({ statusCode: 400, statusMessage: "Missing 'file' field" });
  }

  if (filePart.data.byteLength > MAX_FILE_BYTES) {
    throw createError({ statusCode: 413, statusMessage: "Image exceeds 8 MB limit" });
  }

  const mimeType = filePart.type || "image/jpeg";
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw createError({
      statusCode: 415,
      statusMessage: "Unsupported image format (use JPEG, PNG, WebP, or GIF)",
    });
  }

  let outputBuffer: Buffer;
  let finalMime = mimeType;
  let width = 0;
  let height = 0;

  if (mimeType === "image/gif") {
    const meta = await sharp(filePart.data, { animated: true }).metadata();
    width = meta.width || 800;
    height = meta.pageHeight || meta.height || 600;
    outputBuffer = Buffer.from(filePart.data);
  } else {
    // Strip EXIF/GPS metadata and apply orientation cleanly; resize overly huge photos to max 2048px
    const pipeline = sharp(filePart.data)
      .rotate()
      .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true });

    if (mimeType === "image/png") {
      outputBuffer = await pipeline.png({ compressionLevel: 8 }).toBuffer();
      finalMime = "image/png";
    } else if (mimeType === "image/webp") {
      outputBuffer = await pipeline.webp({ quality: 88 }).toBuffer();
      finalMime = "image/webp";
    } else {
      outputBuffer = await pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer();
      finalMime = "image/jpeg";
    }

    const meta = await sharp(outputBuffer).metadata();
    width = meta.width || 1200;
    height = meta.height || 800;
  }

  const blobKey = `${crypto.randomUUID()}.${extensionForMime(finalMime)}`;
  await saveMediaBlob(blobKey, outputBuffer, finalMime);

  return {
    blobKey,
    url: `/ap/media/${blobKey}`,
    mimeType: finalMime,
    width,
    height,
  };
});
