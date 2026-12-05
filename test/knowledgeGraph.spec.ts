import { describe, expect, it } from "vitest";
import {
  GOGAM_IDENTITY,
  PETRI_IDENTITY,
  buildKnowledgeGraph,
  buildMicroblogPostGraph,
  buildMicroblogProfileGraph,
} from "../utils/knowledgeGraph";

const defaultOptions = {
  siteUrl: "https://gogam.eu",
  siteName: "Gogam",
  defaultLocale: "fi",
  documentLocale: "en",
};

describe("buildKnowledgeGraph", () => {
  it("builds full Organization Master Node and Game stubs on the Root Identity Hub (/)", () => {
    const graphResult = buildKnowledgeGraph(
      {
        title: "Gogam",
        description: "Finnish indie TTRPG studio",
        path: "/en",
        canonical: "/en",
        organization: {
          name: "Gogam",
          url: "https://gogam.eu",
          sameAs: ["https://www.youtube.com/@gogameu"],
          founder: {
            name: "Petri Leinonen",
          },
          games: [
            {
              "@type": "Game",
              "@id": "https://gogam.eu/#game-cars-and-family",
              name: "Cars and Family",
            },
          ],
        },
      },
      defaultOptions,
    );

    const nodes = graphResult["@graph"];
    const orgNode = nodes.find((n) => n["@type"] === "Organization");
    expect(orgNode).toBeDefined();
    expect(orgNode?.["@id"]).toBe(GOGAM_IDENTITY["@id"]);
    expect(orgNode?.sameAs).toEqual(["https://www.youtube.com/@gogameu"]);

    // Founder on / is still a stub pointing to Petri's master node
    const personNode = nodes.find((n) => n["@type"] === "Person");
    expect(personNode).toEqual({
      "@type": "Person",
      "@id": PETRI_IDENTITY["@id"],
      name: "Petri Leinonen",
    });

    // Homepage Game stub is emitted and linked in WebPage.mainEntity
    const gameNode = nodes.find((n) => n["@type"] === "Game");
    expect(gameNode).toEqual({
      "@type": "Game",
      "@id": "https://gogam.eu/#game-cars-and-family",
      name: "Cars and Family",
    });

    const webPageNode = nodes.find((n) => n["@type"] === "WebPage");
    expect(webPageNode?.mainEntity).toEqual([{ "@id": "https://gogam.eu/#game-cars-and-family" }]);
  });

  it("builds full Person Master Node on the Person Identity Hub (/en/petri-leinonen)", () => {
    const graphResult = buildKnowledgeGraph(
      {
        title: "Petri Leinonen",
        description: "Game designer",
        path: "/en/petri-leinonen",
        canonical: "/en/petri-leinonen",
        organization: {
          name: "Gogam",
        },
        author: {
          name: "Petri Leinonen",
          jobTitle: "Game Designer",
          sameAs: PETRI_IDENTITY.sameAs,
          knowsAbout: ["Tabletop role-playing games", "https://www.wikidata.org/wiki/Q1643932"],
        },
      },
      defaultOptions,
    );

    const nodes = graphResult["@graph"];
    // Organization on /en/petri-leinonen must be a Stub
    const orgNode = nodes.find((n) => n["@type"] === "Organization");
    expect(orgNode).toEqual({
      "@type": "Organization",
      "@id": GOGAM_IDENTITY["@id"],
      name: "Gogam",
    });

    // Person on /en/petri-leinonen is the full Master Node
    const personNode = nodes.find((n) => n["@type"] === "Person");
    expect(personNode?.["@id"]).toBe(PETRI_IDENTITY["@id"]);
    expect(personNode?.sameAs).toEqual(PETRI_IDENTITY.sameAs);
    expect(personNode?.jobTitle).toBe("Game Designer");
    expect(personNode?.knowsAbout).toEqual([
      { "@type": "Thing", name: "Tabletop role-playing games" },
      {
        "@type": "Thing",
        "@id": "https://www.wikidata.org/wiki/Q1643932",
        sameAs: "https://www.wikidata.org/wiki/Q1643932",
      },
    ]);
  });

  it("emits strict Person and Organization stubs on Game subpages", () => {
    const graphResult = buildKnowledgeGraph(
      {
        title: "Sormusaave",
        description: "Solo TTRPG",
        path: "/en/games/the-ring-wraith",
        canonical: "/en/games/the-ring-wraith",
        contentType: ["Game", "CreativeWork"],
        organization: {
          name: "Gogam",
        },
        author: {
          name: "Petri Leinonen",
        },
      },
      defaultOptions,
    );

    const nodes = graphResult["@graph"];
    const orgNode = nodes.find((n) => n["@type"] === "Organization");
    expect(orgNode).toEqual({
      "@type": "Organization",
      "@id": GOGAM_IDENTITY["@id"],
      name: "Gogam",
    });

    const personNode = nodes.find((n) => n["@type"] === "Person");
    expect(personNode).toEqual({
      "@type": "Person",
      "@id": PETRI_IDENTITY["@id"],
      name: "Petri Leinonen",
    });

    const gameNode = nodes.find((n) => n["@id"] === "https://gogam.eu/#game-the-ring-wraith");
    expect(gameNode).toBeDefined();
    expect(gameNode?.author).toEqual({
      "@id": PETRI_IDENTITY["@id"],
      name: "Petri Leinonen",
    });
  });

  it("preserves third-party author identity instead of overwriting with Petri's @id", () => {
    const graphResult = buildKnowledgeGraph(
      {
        title: "Kärpästen herra",
        description: "LoF",
        path: "/fi/games/karpasten-herra",
        canonical: "/fi/games/karpasten-herra",
        contentType: "Game",
        author: {
          "@type": "Person",
          name: "Wille Ruotsalainen",
          sameAs: ["https://rpggeek.com/rpgdesigner/114842/wille-ruotsalainen"],
        },
      },
      defaultOptions,
    );

    const nodes = graphResult["@graph"];
    const personNode = nodes.find((n) => n["@type"] === "Person");
    expect(personNode).toEqual({
      "@type": "Person",
      "@id": "https://gogam.eu/#author-wille-ruotsalainen",
      name: "Wille Ruotsalainen",
      sameAs: ["https://rpggeek.com/rpgdesigner/114842/wille-ruotsalainen"],
    });

    const gameNode = nodes.find((n) => n["@id"] === "https://gogam.eu/#game-karpasten-herra");
    expect(gameNode?.author).toEqual({
      "@id": "https://gogam.eu/#author-wille-ruotsalainen",
      name: "Wille Ruotsalainen",
    });
  });

  it("emits Article node and links WebPage.mainEntity on news posts", () => {
    const graphResult = buildKnowledgeGraph(
      {
        title: "Kantamaan seikkailut",
        description: "New RPG announcement",
        path: "/fi/uutiset/kantamaan-seikkailut",
        canonical: "/fi/2026/09/24/kantamaan-seikkailut",
        template: "article",
        datePublished: "2026-09-24",
        author: {
          name: "Petri Leinonen",
        },
      },
      { ...defaultOptions, documentLocale: "fi" },
    );

    const nodes = graphResult["@graph"];
    const articleNode = nodes.find((n) => n["@type"] === "Article");
    expect(articleNode).toBeDefined();
    expect(articleNode?.["@id"]).toBe(
      "https://gogam.eu/fi/2026/09/24/kantamaan-seikkailut#article",
    );
    expect(articleNode?.datePublished).toBe("2026-09-24");

    const webPageNode = nodes.find((n) => n["@type"] === "WebPage");
    expect(webPageNode?.mainEntity).toEqual({
      "@id": "https://gogam.eu/fi/2026/09/24/kantamaan-seikkailut#article",
    });
  });

  it("builds CollectionPage JSON-LD with strict Stub Reference for /@petri", () => {
    const graphResult = buildMicroblogProfileGraph({
      handle: "petri",
      displayName: "Petri Leinonen",
      summaryFi: "Suomalainen pelisuunnittelija",
      summaryEn: "Finnish game designer",
    });
    const nodes = graphResult["@graph"];
    const personStub = nodes.find((n) => n["@type"] === "Person");
    expect(personStub).toEqual({
      "@type": "Person",
      "@id": PETRI_IDENTITY["@id"],
      name: "Petri Leinonen",
    });
    const collectionPage = nodes.find((n) => n["@type"] === "CollectionPage");
    expect(collectionPage?.url).toBe("https://gogam.eu/@petri");
  });

  it("builds SocialMediaPosting JSON-LD with Stub References and ImageObject dimensions", () => {
    const graphResult = buildMicroblogPostGraph(
      {
        id: "abc123",
        actorHandle: "gogam",
        contentMarkdown: "Uusi julkaisu Eevenkotoon!",
        lang: "fi",
        publishedAt: "2026-12-05T10:00:00.000Z",
        media: [{ url: "/ap/media/pic.webp", width: 800, height: 600, altText: "Kansi" }],
      },
      {
        handle: "gogam",
        displayName: "Gogam",
        summaryFi: "Kustantamo",
        summaryEn: "Publisher",
      },
    );
    const nodes = graphResult["@graph"];
    const postNode = nodes.find((n) => n["@type"] === "SocialMediaPosting");
    expect(postNode).toBeDefined();
    expect(postNode?.author).toEqual({
      "@id": GOGAM_IDENTITY["@id"],
      name: "Gogam",
    });
    expect(postNode?.image).toEqual([
      {
        "@type": "ImageObject",
        url: "https://gogam.eu/ap/media/pic.webp",
        width: "800",
        height: "600",
        caption: "Kansi",
      },
    ]);
    expect(nodes.some((n) => n["@type"] === "Review")).toBe(false);
  });
});
