import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import { serve } from "../src/gateway.ts";
import { Harness } from "../src/harness.ts";
import { otaDir, pickMobileRelease } from "../src/mobile-ota.ts";
import { createUser } from "../src/users.ts";

describe("rilis yang membawa APK Android", () => {
  const apk = (name: string) => ({ name, browser_download_url: `https://contoh/${name}` });
  const lama = { tag_name: "mobile-v0.2.0", assets: [apk("pralite-android-mobile-v0.2.0.apk")] };

  test("satu tag untuk Pralite + aplikasi: versi app dibaca dari nama APK, bukan dari tag", () => {
    const r = pickMobileRelease([{ tag_name: "v0.16.0", assets: [apk("pralite-android-v0.3.0.apk")] }, lama]);
    expect([r?.rel.tag_name, r?.version, r?.apk?.name]).toEqual(["v0.16.0", "0.3.0", "pralite-android-v0.3.0.apk"]);
  });

  test("APK belum terpasang di rilis baru (masih di-build), draft, dan rilis OTA dilewati", () => {
    const r = pickMobileRelease([
      { tag_name: "v0.17.0", assets: [] },
      { tag_name: "v0.16.1", draft: true, assets: [apk("pralite-android-v0.3.1.apk")] },
      { tag_name: "mobile-ota-latest", assets: [{ name: "pralite-ota-android-rv1.0.0.tar.gz" }] },
      lama,
    ]);
    expect([r?.rel.tag_name, r?.version]).toEqual(["mobile-v0.2.0", "0.2.0"]);
    expect(pickMobileRelease([{ tag_name: "v0.15.0" }])).toBeNull();
  });
});

describe("self-hosted Expo Updates OTA protocol v1", () => {
  const root = mkdtempSync(join(tmpdir(), "pralite-ota-"));
  const homeDir = join(root, "home");
  const wsDir = join(root, "ws");
  const masterToken = "ota-master-token-123456";
  let h: Harness;
  let srv: ReturnType<typeof serve>;
  let baseUrl = "";
  let memberToken = "";

  const updateUuid = "11111111-2222-4333-8444-555555555555";
  const bundleBytes = Buffer.from("console.log('pralite ota bundle');");
  const iconBytes = Buffer.from("fake-png-bytes");

  beforeAll(() => {
    mkdirSync(homeDir, { recursive: true });
    mkdirSync(wsDir, { recursive: true });
    // Matikan panggilan GitHub nyata saat unit test dengan repo lokal dummy
    process.env.PRALITE_MOBILE_REPO = "invalid/nonexistent-test-repo";

    const dir = otaDir(homeDir, "1.0.0");
    mkdirSync(join(dir, "_expo", "static", "js", "android"), { recursive: true });
    mkdirSync(join(dir, "assets"), { recursive: true });
    writeFileSync(join(dir, "_expo", "static", "js", "android", "entry.hbc"), bundleBytes);
    writeFileSync(join(dir, "assets", "icon.png"), iconBytes);
    writeFileSync(
      join(dir, "metadata.json"),
      JSON.stringify({
        version: 0,
        bundler: "metro",
        fileMetadata: {
          android: {
            bundle: "_expo/static/js/android/entry.hbc",
            assets: [{ path: "assets/icon.png", ext: "png" }],
          },
        },
      }),
    );
    writeFileSync(
      join(dir, "ota-meta.json"),
      JSON.stringify({
        id: updateUuid,
        createdAt: "2026-12-18T05:00:00Z",
        runtimeVersion: "1.0.0",
        version: "0.2.0",
        tag: "mobile-ota-latest",
      }),
    );

    memberToken = createUser(homeDir, {
      id: "anggota",
      name: "Anggota",
      role: "member",
      scopes: { personalSpace: true },
    }).token;

    const cfg = loadConfig(wsDir, {
      homeDir,
      port: 0,
      gateway: { host: "127.0.0.1", token: masterToken, allowedHosts: [] },
    });
    h = new Harness(cfg);
    srv = serve(h, 0, "127.0.0.1");
    baseUrl = `http://127.0.0.1:${srv.port}`;
  });

  afterAll(() => {
    delete process.env.PRALITE_MOBILE_REPO;
    srv?.stop(true);
    h?.stop();
    rmSync(root, { recursive: true, force: true });
  });

  test("manifest wajib auth, mengembalikan protokol Expo v1 valid + HMAC-signed asset URLs", async () => {
    // Tanpa token → 401
    expect((await fetch(`${baseUrl}/api/mobile/ota/manifest`)).status).toBe(401);

    // Member pun boleh ambil OTA manifest!
    const res = await fetch(`${baseUrl}/api/mobile/ota/manifest`, {
      headers: {
        Authorization: `Bearer ${memberToken}`,
        "expo-platform": "android",
        "expo-runtime-version": "1.0.0",
      },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("expo-protocol-version")).toBe("1");
    expect(res.headers.get("expo-sfv-version")).toBe("0");

    const manifest = (await res.json()) as any;
    expect(manifest.id).toBe(updateUuid);
    expect(manifest.runtimeVersion).toBe("1.0.0");
    expect(manifest.launchAsset.hash).toBe(createHash("sha256").update(bundleBytes).digest("base64url"));
    expect(manifest.assets).toHaveLength(1);

    // Asset URL bertanda tangan HMAC bisa diunduh TANPA header Authorization (sesuai FileDownloader.kt)
    const dlBundle = await fetch(`${baseUrl}${manifest.launchAsset.url}`);
    expect(dlBundle.status).toBe(200);
    expect(Buffer.from(await dlBundle.arrayBuffer()).toString()).toBe(bundleBytes.toString());

    // Asset URL tanpa signature & tanpa auth ditolak 401
    const unsigned = await fetch(`${baseUrl}/api/mobile/ota/assets/1.0.0/_expo/static/js/android/entry.hbc`);
    expect(unsigned.status).toBe(401);
  });

  test("jika expo-current-update-id sama dengan versi terbaru → balas 204 No Content", async () => {
    const res = await fetch(`${baseUrl}/api/mobile/ota/manifest`, {
      headers: {
        Authorization: `Bearer ${masterToken}`,
        "expo-platform": "android",
        "expo-runtime-version": "1.0.0",
        "expo-current-update-id": updateUuid,
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("expo-protocol-version")).toBe("1");
  });

  test("runtimeVersion yang belum punya bundle → balas 204 No Content", async () => {
    const res = await fetch(`${baseUrl}/api/mobile/ota/manifest`, {
      headers: {
        Authorization: `Bearer ${masterToken}`,
        "expo-platform": "android",
        "expo-runtime-version": "9.9.9",
      },
    });
    expect(res.status).toBe(204);
  });
});
