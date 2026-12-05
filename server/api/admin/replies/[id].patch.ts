import crypto from "node:crypto";
import { createError, defineEventHandler, getRouterParam, readBody } from "h3";
import { z } from "zod";
import { requireAdminSession } from "../../../utils/adminAuth";
import { extractDomainFromUri, getFediverseStore } from "../../../utils/fediverseStore";

const actionSchema = z.object({
  action: z.enum(["approve", "hide", "trust", "block-actor", "block-domain"]),
});

export default defineEventHandler(async (event) => {
  requireAdminSession(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing reply id" });
  }

  const body = await readBody(event);
  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid moderation action" });
  }

  const store = getFediverseStore();
  const reply = await store.getReplyById(id);
  if (!reply) {
    throw createError({ statusCode: 404, statusMessage: "Reply not found" });
  }

  switch (parsed.data.action) {
    case "approve": {
      const updated = await store.updateReplyStatus(id, "approved");
      return { reply: updated };
    }
    case "hide": {
      const updated = await store.updateReplyStatus(id, "hidden");
      return { reply: updated };
    }
    case "trust": {
      await store.addTrustedActor(reply.authorUri, reply.authorHandle);
      const updated = await store.updateReplyStatus(id, "approved");
      return { reply: updated, trusted: true };
    }
    case "block-actor": {
      await store.addBlock(
        crypto.randomUUID(),
        "actor",
        reply.authorUri,
        `Blocked via reply moderation (${reply.authorHandle})`,
      );
      const updated = await store.updateReplyStatus(id, "hidden");
      return { reply: updated, blocked: reply.authorUri };
    }
    case "block-domain": {
      const domain = extractDomainFromUri(reply.authorUri);
      if (!domain) {
        throw createError({
          statusCode: 400,
          statusMessage: "Cannot extract domain from author URI",
        });
      }
      await store.addBlock(
        crypto.randomUUID(),
        "domain",
        domain,
        `Domain blocked via reply moderation (${reply.authorHandle})`,
      );
      const updated = await store.updateReplyStatus(id, "hidden");
      return { reply: updated, blocked: domain };
    }
  }
});
