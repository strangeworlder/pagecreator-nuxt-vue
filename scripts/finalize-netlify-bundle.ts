import fs from "node:fs";
import path from "node:path";

interface NitroPackageCandidate {
  name: string;
  version: string;
  dirPath: string;
}

function compareSemverDesc(a: string, b: string): number {
  const partsA = a
    .split("-")[0]
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
  const partsB = b
    .split("-")[0]
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < len; i++) {
    const diff = (partsB[i] ?? 0) - (partsA[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

function materializeSymlinks(dir: string): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".nitro") continue;
    const fullPath = path.join(dir, entry.name);
    let stats: fs.Stats;
    try {
      stats = fs.lstatSync(fullPath);
    } catch {
      continue;
    }
    if (stats.isSymbolicLink()) {
      try {
        const realTarget = fs.realpathSync(fullPath);
        fs.rmSync(fullPath, { recursive: true, force: true });
        fs.cpSync(realTarget, fullPath, { recursive: true, dereference: true });
      } catch (err) {
        console.warn(`[finalize-netlify-bundle] Failed to dereference ${fullPath}:`, err);
      }
      continue;
    }
    if (stats.isDirectory()) {
      materializeSymlinks(fullPath);
    }
  }
}

function readPackageJson(pkgDir: string): {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
} | null {
  const pkgJsonPath = path.join(pkgDir, "package.json");
  if (!fs.existsSync(pkgJsonPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(pkgJsonPath, "utf8")) as {
      name?: string;
      version?: string;
      dependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
  } catch {
    return null;
  }
}

function collectNitroCandidates(nitroDir: string): Map<string, NitroPackageCandidate[]> {
  const map = new Map<string, NitroPackageCandidate[]>();
  if (!fs.existsSync(nitroDir)) return map;

  for (const entry of fs.readdirSync(nitroDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dirPath = path.join(nitroDir, entry.name);
    const pkg = readPackageJson(dirPath);
    if (!pkg?.name) continue;
    const list = map.get(pkg.name) ?? [];
    list.push({ name: pkg.name, version: pkg.version || "0.0.0", dirPath });
    map.set(pkg.name, list);
  }

  for (const list of map.values()) {
    list.sort((a, b) => compareSemverDesc(a.version, b.version));
  }
  return map;
}

function pickCandidateForRange(
  candidates: NitroPackageCandidate[],
  rangeSpec: string,
): NitroPackageCandidate | undefined {
  const cleaned = rangeSpec.replace(/^[\^~>=<\s]+/, "");
  const wantedMajor = Number.parseInt(cleaned.split(".")[0] || "", 10);
  if (!Number.isNaN(wantedMajor)) {
    const majorMatch = candidates.find(
      (c) => Number.parseInt(c.version.split(".")[0] || "", 10) === wantedMajor,
    );
    if (majorMatch) return majorMatch;
  }
  return candidates[0];
}

function listTopLevelPackageDirs(nmDir: string): string[] {
  const dirs: string[] = [];
  if (!fs.existsSync(nmDir)) return dirs;
  for (const entry of fs.readdirSync(nmDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === ".nitro" || entry.name === ".bin") continue;
    const full = path.join(nmDir, entry.name);
    if (entry.name.startsWith("@")) {
      for (const sub of fs.readdirSync(full, { withFileTypes: true })) {
        if (sub.isDirectory()) dirs.push(path.join(full, sub.name));
      }
    } else {
      dirs.push(full);
    }
  }
  return dirs;
}

function materializeNitroDependencies(nmDir: string): void {
  const candidates = collectNitroCandidates(path.join(nmDir, ".nitro"));
  if (candidates.size === 0) return;

  for (const [pkgName, versions] of candidates.entries()) {
    const newest = versions[0];
    if (!newest) continue;
    const rootDest = path.join(nmDir, pkgName);
    if (!fs.existsSync(rootDest)) {
      fs.mkdirSync(path.dirname(rootDest), { recursive: true });
      fs.cpSync(newest.dirPath, rootDest, { recursive: true, dereference: true });
    }
  }

  for (const pkgDir of listTopLevelPackageDirs(nmDir)) {
    const pkg = readPackageJson(pkgDir);
    if (!pkg) continue;
    const deps = { ...pkg.dependencies, ...pkg.optionalDependencies };
    for (const [depName, rangeSpec] of Object.entries(deps)) {
      const options = candidates.get(depName);
      if (!options || options.length === 0) continue;
      const localDepPath = path.join(pkgDir, "node_modules", depName);
      if (fs.existsSync(localDepPath)) continue;
      const rootDepPath = path.join(nmDir, depName);
      if (options.length > 1 || !fs.existsSync(rootDepPath)) {
        const chosen = pickCandidateForRange(options, rangeSpec);
        if (chosen) {
          fs.mkdirSync(path.dirname(localDepPath), { recursive: true });
          fs.cpSync(chosen.dirPath, localDepPath, { recursive: true, dereference: true });
        }
      }
    }
  }
}

function wrapServerEntrypoint(serverDir: string): void {
  const serverEntryPath = path.join(serverDir, "server.mjs");
  if (!fs.existsSync(serverEntryPath)) return;

  const current = fs.readFileSync(serverEntryPath, "utf8");
  const configMatch = current.match(/export\s+const\s+config\s*=\s*\{[\s\S]*?\};/);
  const configBlock = configMatch?.[0]
    ? configMatch[0]
    : `export const config = {
  name: "server handler",
  generator: "nuxt@3.19.3",
  path: "/*",
  nodeBundler: "none",
  includedFiles: ["**"],
  excludedPath: ["/.netlify/*","/_nuxt/*"],
  preferStatic: true,
};`;

  const wrapped = `let cachedHandlerPromise;

async function loadHandler() {
  if (!cachedHandlerPromise) {
    cachedHandlerPromise = import("./main.mjs")
      .then((m) => m.default)
      .catch((err) => {
        cachedHandlerPromise = undefined;
        throw err;
      });
  }
  return cachedHandlerPromise;
}

export default async function handler(req, context) {
  try {
    const fn = await loadHandler();
    return await fn(req, context);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const stack = err instanceof Error ? err.stack : undefined;
    console.error(\`[server-bootstrap] \${process.version} error:\`, err);
    const userMessage = \`Palvelinvirhe (\${process.version}): \${message}\`;
    return new Response(
      JSON.stringify({
        error: true,
        statusCode: 500,
        statusMessage: "Internal Server Error",
        message: userMessage,
        data: { userMessage, nodeVersion: process.version, stack },
      }),
      {
        status: 500,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
        },
      },
    );
  }
}

${configBlock}
`;

  fs.writeFileSync(serverEntryPath, wrapped, "utf8");
}

function main(): void {
  const distDir = path.join(process.cwd(), "dist");
  fs.rmSync(path.join(distDir, "admin"), { recursive: true, force: true });
  fs.rmSync(path.join(distDir, "admin.html"), { recursive: true, force: true });

  const serverDir = path.join(process.cwd(), ".netlify", "functions-internal", "server");
  if (!fs.existsSync(serverDir)) {
    return;
  }

  const nmDir = path.join(serverDir, "node_modules");
  materializeSymlinks(nmDir);
  materializeNitroDependencies(nmDir);
  wrapServerEntrypoint(serverDir);
  console.info("[finalize-netlify-bundle] Materialized Nitro dependencies and wrapped server.mjs.");
}

main();
