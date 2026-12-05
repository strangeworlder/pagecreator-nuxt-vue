import fs from "node:fs/promises";
import path from "node:path";
import { getStore } from "@netlify/blobs";

const BLOB_STORE_NAME = "fediverse-media";

function isNetlifyBlobRuntime(): boolean {
  return process.env.NETLIFY === "true" || Boolean(process.env.NETLIFY_BLOBS_CONTEXT);
}

function getLocalBlobDir(): string {
  return path.join(process.cwd(), ".data", "blobs");
}

export async function saveMediaBlob(key: string, buffer: Buffer, mimeType: string): Promise<void> {
  if (isNetlifyBlobRuntime()) {
    const store = getStore(BLOB_STORE_NAME);
    const arrayBuffer = buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    ) as ArrayBuffer;
    await store.set(key, arrayBuffer, {
      metadata: { mimeType },
    });
    return;
  }

  const dir = getLocalBlobDir();
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, key), buffer);
  await fs.writeFile(path.join(dir, `${key}.meta.json`), JSON.stringify({ mimeType }), "utf8");
}

export async function readMediaBlob(
  key: string,
): Promise<{ data: Uint8Array; mimeType: string } | null> {
  if (!/^[a-zA-Z0-9._-]+$/.test(key)) {
    return null;
  }

  if (isNetlifyBlobRuntime()) {
    const store = getStore(BLOB_STORE_NAME);
    const res = await store.getWithMetadata(key, { type: "arrayBuffer" });
    if (!res) return null;
    const mimeType =
      typeof res.metadata?.mimeType === "string"
        ? res.metadata.mimeType
        : "application/octet-stream";
    return {
      data: new Uint8Array(res.data),
      mimeType,
    };
  }

  const filePath = path.join(getLocalBlobDir(), key);
  const metaPath = path.join(getLocalBlobDir(), `${key}.meta.json`);
  try {
    const data = await fs.readFile(filePath);
    let mimeType = "application/octet-stream";
    try {
      const metaRaw = await fs.readFile(metaPath, "utf8");
      const meta = JSON.parse(metaRaw) as { mimeType?: string };
      if (meta.mimeType) mimeType = meta.mimeType;
    } catch {
      // Fallback by extension
      if (key.endsWith(".png")) mimeType = "image/png";
      else if (key.endsWith(".webp")) mimeType = "image/webp";
      else if (key.endsWith(".gif")) mimeType = "image/gif";
      else mimeType = "image/jpeg";
    }
    return { data: new Uint8Array(data), mimeType };
  } catch {
    return null;
  }
}
