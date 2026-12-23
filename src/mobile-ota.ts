/**
 * Self-hosted Expo Updates Protocol v1 (OTA) server untuk Pralite Mobile.
 *
 * - Bundle OTA disimpan di `~/.pralite/mobile-ota/<runtimeVersion>/` (hasil `expo export`).
 * - Otomatis sinkronisasi dari GitHub Releases (`pralite-ota-android-rv<rv>.tar.gz`, cache 5 menit)
 *   sehingga setiap rilis OTA baru langsung mengalir ke semua HP yang terhubung ke server Pralite ini
 *   tanpa perlu install ulang APK.
 * - Manifest (`/api/mobile/ota/manifest`) wajib autentikasi Bearer (owner / member / collaborator).
 * - Asset (`/api/mobile/ota/assets/<rv>/<path>`) dilindungi HMAC-SHA256 berbatas waktu (15 menit)
 *   agar `FileDownloader` bawaan `expo-updates` bisa mengunduh bundle & aset dengan aman.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { extname, join, posix } from "node:path";
import { VERSION } from "./version.ts";

/**
 * Rilis GitHub terbaru yang membawa aplikasi Android. Sejak 0.16.0 APK menumpang di rilis Pralite (`vX.Y.Z`) dengan nama
 * `pralite-android-v<versi app>.apk`; rilis lama memakai tag sendiri (`mobile-v<versi app>`). Rilis Pralite yang APK-nya
 * belum/tidak ada dilewati, jadi aplikasi tidak menawarkan unduhan yang belum siap.
 */
export function pickMobileRelease(releases: any[]): { rel: any; apk: any | null; version: string } | null {
  for (const rel of releases) {
    if (!rel || rel.draft || typeof rel.tag_name !== "string") continue;
    const apk = (Array.isArray(rel.assets) ? rel.assets : []).find((a: any) => typeof a?.name === "string" && a.name.endsWith(".apk")) ?? null;
    if (rel.tag_name.startsWith("mobile-v")) return { rel, apk, version: rel.tag_name.slice("mobile-v".length) };
    const version = /^v\d/.test(rel.tag_name) ? apk?.name.match(/-v(\d+\.\d+\.\d+)\.apk$/)?.[1] : undefined;
    if (version) return { rel, apk, version };
  }
  return null;
}

const RV_RE = /^[A-Za-z0-9._-]{1,32}$/;
const ASSET_SIG_TTL_MS = 15 * 60_000;
const SYNC_TTL_MS = 5 * 60_000;

export interface OtaMeta {
  id: string; // UUID v4
  createdAt: string; // ISO 8601
  runtimeVersion: string;
  version?: string;
  tag?: string;
  sha?: string;
}

interface ExportMetadata {
  version: number;
  bundler: string;
  fileMetadata?: Record<
    string,
    {
      bundle: string;
      assets?: { path: string; ext: string }[];
    }
  >;
}

const MIME: Record<string, string> = {
  ".js": "application/javascript",
  ".hbc": "application/javascript",
  ".bundle": "application/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const mimeFor = (ext: string) => MIME[ext.startsWith(".") ? ext.toLowerCase() : `.${ext.toLowerCase()}`] ?? "application/octet-stream";

const sha256Base64Url = (buf: Buffer) => createHash("sha256").update(buf).digest("base64url");
const md5Hex = (buf: Buffer) => createHash("md5").update(buf).digest("hex");

export function signOtaAsset(secret: string, rv: string, relPath: string, exp: number): string {
  return createHmac("sha256", `${secret}:ota`).update(`${rv}:${relPath}:${exp}`).digest("base64url");
}

export function verifyOtaAssetSig(
  secret: string,
  rv: string,
  relPath: string,
  expRaw: string | null,
  sig: string | null,
): boolean {
  if (!expRaw || !sig) return false;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const expected = signOtaAsset(secret, rv, relPath, exp);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function otaDir(homeDir: string, runtimeVersion: string): string {
  if (!RV_RE.test(runtimeVersion)) throw new Error("runtimeVersion tidak valid");
  return join(homeDir, "mobile-ota", runtimeVersion);
}

const lastSyncAttempt = new Map<string, number>();

/**
 * Unduh & ekstrak `pralite-ota-android-rv<rv>.tar.gz` terbaru dari GitHub Releases ke `~/.pralite/mobile-ota/<rv>/`.
 * Aman dipanggil berkala (dibatasi cache 5 menit per runtimeVersion kecuali `force = true`).
 */
export async function syncOtaFromGithub(
  homeDir: string,
  runtimeVersion: string,
  force = false,
): Promise<{ synced: boolean; tag?: string; id?: string; error?: string }> {
  if (!RV_RE.test(runtimeVersion)) return { synced: false, error: "runtimeVersion tidak valid" };
  const key = `${homeDir}:${runtimeVersion}`;
  const prevAt = lastSyncAttempt.get(key) ?? 0;
  if (!force && Date.now() - prevAt < SYNC_TTL_MS) {
    return { synced: false };
  }
  lastSyncAttempt.set(key, Date.now());

  const repo = process.env.PRALITE_MOBILE_REPO?.trim() || "Nayerim-AI/pralite";
  const assetName = `pralite-ota-android-rv${runtimeVersion}.tar.gz`;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": `pralite/${VERSION}`,
  };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=15`, {
      headers,
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return { synced: false, error: `GitHub HTTP ${res.status}` };
    const releases = (await res.json()) as any[];
    let hit: { tag: string; assetId: number; updatedAt: string; url: string } | null = null;
    for (const rel of releases) {
      if (rel.draft || !Array.isArray(rel.assets)) continue;
      const a = rel.assets.find((x: any) => x?.name === assetName && typeof x?.browser_download_url === "string");
      if (a) {
        hit = { tag: String(rel.tag_name), assetId: Number(a.id), updatedAt: String(a.updated_at ?? ""), url: String(a.browser_download_url) };
        break;
      }
    }
    if (!hit) return { synced: false };

    const targetDir = otaDir(homeDir, runtimeVersion);
    const markerFile = join(targetDir, ".synced.json");
    if (existsSync(markerFile)) {
      try {
        const cur = JSON.parse(readFileSync(markerFile, "utf8"));
        if (cur.assetId === hit.assetId && cur.updatedAt === hit.updatedAt && existsSync(join(targetDir, "ota-meta.json"))) {
          return { synced: false, tag: hit.tag };
        }
      } catch {}
    }

    const dl = await fetch(hit.url, {
      headers: { "User-Agent": `pralite/${VERSION}` },
      signal: AbortSignal.timeout(45_000),
    });
    if (!dl.ok) return { synced: false, error: `Download OTA HTTP ${dl.status}` };
    const tarBuf = Buffer.from(await dl.arrayBuffer());

    const parent = join(homeDir, "mobile-ota");
    mkdirSync(parent, { recursive: true });
    const stage = join(parent, `.stage-${runtimeVersion}-${Date.now()}`);
    const tarFile = `${stage}.tar.gz`;
    mkdirSync(stage, { recursive: true });
    writeFileSync(tarFile, tarBuf);
    try {
      const proc = Bun.spawnSync(["tar", "-xzf", tarFile, "-C", stage]);
      if (proc.exitCode !== 0) {
        throw new Error(`tar gagal: ${proc.stderr.toString()}`);
      }
      if (!existsSync(join(stage, "metadata.json")) || !existsSync(join(stage, "ota-meta.json"))) {
        throw new Error("arsip OTA tidak lengkap (metadata.json / ota-meta.json tidak ditemukan)");
      }
      writeFileSync(join(stage, ".synced.json"), JSON.stringify({ ...hit, syncedAt: Date.now() }, null, 2));
      const backup = `${targetDir}.old-${Date.now()}`;
      if (existsSync(targetDir)) renameSync(targetDir, backup);
      renameSync(stage, targetDir);
      if (existsSync(backup)) rmSync(backup, { recursive: true, force: true });
      const meta = JSON.parse(readFileSync(join(targetDir, "ota-meta.json"), "utf8")) as OtaMeta;
      return { synced: true, tag: hit.tag, id: meta.id };
    } finally {
      rmSync(tarFile, { force: true });
      if (existsSync(stage)) rmSync(stage, { recursive: true, force: true });
    }
  } catch (e: any) {
    return { synced: false, error: e?.message ?? String(e) };
  }
}

export function readLocalOtaStatus(homeDir: string, runtimeVersion = "1.0.0"): OtaMeta | null {
  try {
    const f = join(otaDir(homeDir, runtimeVersion), "ota-meta.json");
    if (!existsSync(f)) return null;
    return JSON.parse(readFileSync(f, "utf8")) as OtaMeta;
  } catch {
    return null;
  }
}

const OTA_HEADERS = {
  "expo-protocol-version": "1",
  "expo-sfv-version": "0",
  "cache-control": "private, max-age=0",
};

/**
 * Bangun respons Expo Updates Protocol v1 untuk `GET /api/mobile/ota/manifest`.
 */
export async function handleOtaManifest(req: Request, homeDir: string, secret: string): Promise<Response> {
  const url = new URL(req.url);
  const platform = (req.headers.get("expo-platform") ?? url.searchParams.get("platform") ?? "android").toLowerCase();
  const runtimeVersion = (req.headers.get("expo-runtime-version") ?? url.searchParams.get("runtime-version") ?? "1.0.0").trim();
  const currentUpdateId = req.headers.get("expo-current-update-id")?.trim();

  if (!RV_RE.test(runtimeVersion) || (platform !== "android" && platform !== "ios")) {
    return new Response(JSON.stringify({ error: "platform atau runtimeVersion tidak valid" }), {
      status: 400,
      headers: { "content-type": "application/json", ...OTA_HEADERS },
    });
  }

  // Sinkronisasi best-effort dari GitHub Releases (dibatasi cache 5 menit)
  await syncOtaFromGithub(homeDir, runtimeVersion, url.searchParams.has("refresh"));

  const dir = otaDir(homeDir, runtimeVersion);
  const metaPath = join(dir, "ota-meta.json");
  const exportMetaPath = join(dir, "metadata.json");
  if (!existsSync(metaPath) || !existsSync(exportMetaPath)) {
    return new Response(null, { status: 204, headers: OTA_HEADERS });
  }

  const otaMeta = JSON.parse(readFileSync(metaPath, "utf8")) as OtaMeta;
  if (currentUpdateId && currentUpdateId.toLowerCase() === otaMeta.id.toLowerCase()) {
    return new Response(null, { status: 204, headers: OTA_HEADERS });
  }

  const exportMeta = JSON.parse(readFileSync(exportMetaPath, "utf8")) as ExportMetadata;
  const platMeta = exportMeta.fileMetadata?.[platform];
  if (!platMeta?.bundle) {
    return new Response(null, { status: 204, headers: OTA_HEADERS });
  }

  const exp = Date.now() + ASSET_SIG_TTL_MS;
  const assetUrl = (relPath: string) => {
    const clean = relPath.replace(/^\/+/, "");
    const sig = signOtaAsset(secret, runtimeVersion, clean, exp);
    return `/api/mobile/ota/assets/${encodeURIComponent(runtimeVersion)}/${clean}?exp=${exp}&sig=${encodeURIComponent(sig)}`;
  };

  const bundleRel = platMeta.bundle.replace(/^\/+/, "");
  const bundleAbs = join(dir, bundleRel);
  if (!existsSync(bundleAbs)) {
    return new Response(null, { status: 204, headers: OTA_HEADERS });
  }
  const bundleBuf = readFileSync(bundleAbs);
  const bundleExt = extname(bundleRel) || ".hbc";

  const launchAsset = {
    hash: sha256Base64Url(bundleBuf),
    key: md5Hex(bundleBuf),
    contentType: "application/javascript",
    fileExtension: bundleExt,
    url: assetUrl(bundleRel),
  };

  const assets = (platMeta.assets ?? [])
    .map((a) => {
      const rel = a.path.replace(/^\/+/, "");
      const abs = join(dir, rel);
      if (!existsSync(abs)) return null;
      const buf = readFileSync(abs);
      const ext = a.ext ? (a.ext.startsWith(".") ? a.ext : `.${a.ext}`) : extname(rel);
      return {
        hash: sha256Base64Url(buf),
        key: md5Hex(buf),
        contentType: mimeFor(ext),
        fileExtension: ext,
        url: assetUrl(rel),
      };
    })
    .filter(Boolean);

  const manifest = {
    id: otaMeta.id,
    createdAt: otaMeta.createdAt,
    runtimeVersion,
    launchAsset,
    assets,
    metadata: {
      ...(otaMeta.version ? { version: otaMeta.version } : {}),
      ...(otaMeta.tag ? { tag: otaMeta.tag } : {}),
    },
    extra: {
      expoClient: {
        name: "Pralite",
        slug: "pralite-mobile",
        version: otaMeta.version ?? "0.2.0",
        runtimeVersion,
      },
    },
  };

  return new Response(JSON.stringify(manifest), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...OTA_HEADERS,
    },
  });
}

/**
 * Sajikan file bundle / asset OTA (`GET /api/mobile/ota/assets/<rv>/<relPath>`).
 */
export function handleOtaAsset(url: URL, homeDir: string, secret: string, isAuthed: boolean): Response {
  const m = url.pathname.match(/^\/api\/mobile\/ota\/assets\/([^/]+)\/(.+)$/);
  if (!m) return new Response("not found", { status: 404 });
  const rv = decodeURIComponent(m[1]);
  const relRaw = decodeURIComponent(m[2]).replace(/^\/+/, "");
  // selalu gaya URL ("/"): normalize bawaan Windows membalik garis miring → tanda tangan tidak cocok (401)
  const rel = posix.normalize(relRaw);
  if (!RV_RE.test(rv) || rel.startsWith("..") || rel.includes("\\") || rel.includes("\0")) {
    return new Response("forbidden", { status: 403 });
  }
  const sigOk = verifyOtaAssetSig(secret, rv, rel, url.searchParams.get("exp"), url.searchParams.get("sig"));
  if (!isAuthed && !sigOk) {
    return new Response(JSON.stringify({ error: "butuh autentikasi atau tanda tangan OTA valid" }), {
      status: 401,
      headers: { "content-type": "application/json" },
    });
  }
  const abs = join(otaDir(homeDir, rv), rel);
  if (!existsSync(abs)) return new Response("not found", { status: 404 });
  return new Response(Bun.file(abs), {
    headers: {
      "content-type": mimeFor(extname(abs)),
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    },
  });
}
