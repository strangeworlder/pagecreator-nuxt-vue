import { readServerEnv } from "./adminAuth";
import { getFediverseStore } from "./fediverseStore";

export interface EmailConfig {
  resendApiKey: string;
  emailFrom: string;
  adminEmail: string;
  siteUrl: string;
}

function stripOuterQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function resolveEmailConfig(): EmailConfig {
  return {
    resendApiKey: readServerEnv("RESEND_API_KEY").trim(),
    emailFrom: stripOuterQuotes(
      readServerEnv("NUXT_EMAIL_FROM") || "Gogam Admin <no-reply@gogam.eu>",
    ),
    adminEmail: stripOuterQuotes(readServerEnv("NUXT_ADMIN_EMAIL")).toLowerCase(),
    siteUrl: stripOuterQuotes(
      readServerEnv("NUXT_PUBLIC_SITE_URL") || readServerEnv("URL") || "http://localhost:3000",
    ).replace(/\/$/, ""),
  };
}

export async function sendResendEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  config?: EmailConfig;
}): Promise<{ delivered: boolean; mode: "resend" | "console" }> {
  const cfg = params.config ?? resolveEmailConfig();

  if (!cfg.resendApiKey) {
    console.info(
      `[email:dev-fallback] To: ${params.to} | Subject: ${params.subject}\n${params.text}`,
    );
    return { delivered: false, mode: "console" };
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.resendApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: cfg.emailFrom,
      to: [params.to],
      subject: params.subject,
      html: params.html,
      text: params.text,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(`Resend API error (${response.status}): ${errText}`);
  }

  return { delivered: true, mode: "resend" };
}

export async function sendMagicLinkEmail(
  toEmail: string,
  verifyUrl: string,
): Promise<{ delivered: boolean; mode: "resend" | "console" }> {
  const subject = "Gogam Fediverse – Kertakäyttöinen kirjautumislinkki";
  const text = [
    "Hei,",
    "",
    "Avaa alla oleva linkki viimeistelläksesi kirjautumisen gogam.eu-hallintanäkymään.",
    "Linkki on voimassa 10 minuuttia ja toimii vain kerran:",
    "",
    verifyUrl,
    "",
    "Jos et pyytänyt kirjautumista, voit jättää tämän viestin huomiotta.",
  ].join("\n");

  const html = `
    <div style="font-family: sans-serif; line-height: 1.5; max-width: 520px; margin: 0 auto;">
      <h2 style="margin-bottom: 12px;">Gogam Fediverse – Kirjautuminen</h2>
      <p>Vahvista kirjautuminen gogam.eu-hallintanäkymään avaamalla alla oleva linkki. Linkki on voimassa <strong>10 minuuttia</strong> ja toimii vain kerran.</p>
      <p style="margin: 24px 0;">
        <a href="${verifyUrl}" style="background: #1d4ed8; color: #ffffff; padding: 10px 18px; border-radius: 6px; text-decoration: none; display: inline-block;">
          Vahvista kirjautuminen
        </a>
      </p>
      <p style="font-size: 13px; color: #4b5563;">Jos linkki ei aukea, kopioi osoite selaimeen:<br/><code>${verifyUrl}</code></p>
    </div>
  `.trim();

  return sendResendEmail({ to: toEmail, subject, text, html });
}

export async function notifyIncomingReplyIfDue(replySummary: {
  authorHandle: string;
  authorName: string;
  rootPostId: string;
  snippet: string;
}): Promise<void> {
  const cfg = resolveEmailConfig();
  if (!cfg.adminEmail) return;

  const store = getFediverseStore();
  const stateKey = "incoming_reply_digest";
  const { due, pendingCount } = await store.shouldSendNotification(stateKey, 15);
  if (!due) {
    await store.incrementPendingNotification(stateKey);
    return;
  }

  const adminUrl = `${cfg.siteUrl}/admin`;
  const subject =
    pendingCount > 1
      ? `Gogam Fediverse: ${pendingCount} uutta vastausta odottaa`
      : `Gogam Fediverse: Uusi vastaus käyttäjältä ${replySummary.authorHandle}`;

  const text = [
    `Lähettäjä: ${replySummary.authorName} (${replySummary.authorHandle})`,
    `Viesti: ${replySummary.snippet}`,
    pendingCount > 1 ? `Yhteensä ${pendingCount} uutta viestiä viime ilmoituksen jälkeen.` : "",
    "",
    `Lue ja moderoi hallintanäkymässä: ${adminUrl}`,
  ]
    .filter(Boolean)
    .join("\n");

  const html = `
    <div style="font-family: sans-serif; line-height: 1.5; max-width: 520px; margin: 0 auto;">
      <h3>Uusi Fediverse-vastaus saapunut</h3>
      <p><strong>${replySummary.authorName}</strong> (<code>${replySummary.authorHandle}</code>)</p>
      <blockquote style="border-left: 3px solid #d1d5db; padding-left: 12px; color: #374151;">${replySummary.snippet}</blockquote>
      ${pendingCount > 1 ? `<p><em>Yhteensä ${pendingCount} uutta vastausta edellisen ilmoituksen jälkeen.</em></p>` : ""}
      <p><a href="${adminUrl}">Avaa /admin-hallintanäkymä</a></p>
    </div>
  `.trim();

  try {
    await sendResendEmail({ to: cfg.adminEmail, subject, text, html, config: cfg });
    await store.recordNotificationSent(stateKey);
  } catch (err) {
    console.warn("[email:notifyIncomingReplyIfDue] Failed to send notification:", err);
  }
}
