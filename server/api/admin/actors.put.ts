import { createError, defineEventHandler, readBody } from "h3";
import { z } from "zod";
import { requireAdminSession } from "../../utils/adminAuth";
import { getFediverseStore } from "../../utils/fediverseStore";

const updateActorSchema = z.object({
  handle: z.enum(["petri", "gogam"]),
  displayName: z.string().min(1).max(120),
  summaryFi: z.string().max(1000),
  summaryEn: z.string().max(1000),
  avatarUrl: z.string().min(1).max(500),
  headerUrl: z.string().max(500).optional().nullable(),
});

export default defineEventHandler(async (event) => {
  requireAdminSession(event);
  const body = await readBody(event);
  const parsed = updateActorSchema.safeParse(body);
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid actor profile payload" });
  }

  const store = getFediverseStore();
  const updated = await store.updateActor(parsed.data.handle, {
    displayName: parsed.data.displayName,
    summaryFi: parsed.data.summaryFi,
    summaryEn: parsed.data.summaryEn,
    avatarUrl: parsed.data.avatarUrl,
    headerUrl: parsed.data.headerUrl ?? null,
  });

  if (!updated) {
    throw createError({ statusCode: 404, statusMessage: "Actor not found" });
  }

  return { actor: updated };
});
