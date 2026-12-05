import crypto from "node:crypto";
import { createError, defineEventHandler, readBody } from "h3";
import { z } from "zod";
import { requireAdminSession } from "../../utils/adminAuth";
import { getFediverseStore } from "../../utils/fediverseStore";

const createBlockSchema = z.object({
  targetType: z.enum(["actor", "domain"]),
  targetValue: z.string().min(2).max(500),
  reason: z.string().max(500).optional().nullable(),
});

export default defineEventHandler(async (event) => {
  requireAdminSession(event);
  const body = await readBody(event);
  const parsed = createBlockSchema.safeParse(body);
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid block payload" });
  }

  const store = getFediverseStore();
  const block = await store.addBlock(
    crypto.randomUUID(),
    parsed.data.targetType,
    parsed.data.targetValue.trim(),
    parsed.data.reason ?? null,
  );
  return { block };
});
