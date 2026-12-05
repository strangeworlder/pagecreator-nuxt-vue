import { createError, defineEventHandler, readBody } from "h3";
import { z } from "zod";
import { importRemoteReplyByUrl } from "../../../federation";
import { requireAdminSession } from "../../../utils/adminAuth";

const importSchema = z.object({
  url: z.string().url(),
});

export default defineEventHandler(async (event) => {
  requireAdminSession(event);

  let rawBody: unknown = await readBody(event);
  if (typeof rawBody === "string") {
    try {
      rawBody = JSON.parse(rawBody);
    } catch {
      // Keep original string so safeParse returns a clean 400
    }
  }
  const parsed = importSchema.safeParse(rawBody);
  if (!parsed.success) {
    const userMessage = "Syötä kelvollinen vastauksen URL-osoite.";
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: userMessage,
      data: { userMessage },
    });
  }

  try {
    const reply = await importRemoteReplyByUrl(parsed.data.url);
    return { ok: true, reply };
  } catch (err: unknown) {
    const userMessage = err instanceof Error ? err.message : "Vastauksen tuonti epäonnistui.";
    throw createError({
      statusCode: 400,
      statusMessage: "Bad Request",
      message: userMessage,
      data: { userMessage },
    });
  }
});
