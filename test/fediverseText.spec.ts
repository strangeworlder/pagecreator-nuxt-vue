import { describe, expect, it } from "vitest";
import {
  extractHashtags,
  extractMentionTokens,
  renderPostMarkdown,
  sanitizeIncomingHtml,
} from "../server/utils/fediverseText";

describe("fediverseText", () => {
  it("extracts hashtags and remote mentions while ignoring code blocks", () => {
    const md = "Uusi peli #Eevenkoto ja #TTRPG! Huom @testi@mastodontti.fi `#eiTagi`";
    expect(extractHashtags(md)).toEqual(["Eevenkoto", "TTRPG"]);
    expect(extractMentionTokens(md)).toEqual([
      {
        raw: "@testi@mastodontti.fi",
        username: "testi",
        domain: "mastodontti.fi",
        handle: "@testi@mastodontti.fi",
      },
    ]);
  });

  it("renders post markdown with linked hashtags and resolved mentions", async () => {
    const mentions = new Map([
      [
        "@testi@mastodontti.fi",
        { url: "https://mastodontti.fi/@testi", handle: "@testi@mastodontti.fi" },
      ],
    ]);
    const res = await renderPostMarkdown(
      "Hei @testi@mastodontti.fi, tutustu #Eevenkoto maailmaan!",
      "https://gogam.eu",
      "petri",
      mentions,
    );

    expect(res.html).toContain('href="https://mastodontti.fi/@testi"');
    expect(res.html).toContain('href="https://gogam.eu/@petri?tag=Eevenkoto"');
    expect(res.tags).toEqual(["Eevenkoto"]);
  });

  it("strictly strips unsafe HTML, images, scripts, and iframes from incoming replies", () => {
    const malicious =
      '<p>Hei <strong onclick="alert(1)">maailma</strong>!<img src="https://evil.test/x.png" onerror="alert(2)"><script>evil()</script><iframe src="https://evil.test"></iframe><a href="javascript:alert(3)">bad</a> <a href="https://mastodontti.fi/@user">ok</a></p>';
    const clean = sanitizeIncomingHtml(malicious);

    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("<img");
    expect(clean).not.toContain("<iframe");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("javascript:");
    expect(clean).toContain("<strong>maailma</strong>");
    expect(clean).toContain('href="https://mastodontti.fi/@user"');
    expect(clean).toContain('rel="nofollow ugc noopener noreferrer"');
  });
});
