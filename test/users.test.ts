import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Assistant, assistantHome } from "../src/assistant/assistant.ts";
import { loadConfig } from "../src/config.ts";
import { serve } from "../src/gateway.ts";
import { Harness } from "../src/harness.ts";
import { buildPairingUri, createUser, revokeUser, rotateUserToken, userChatId } from "../src/users.ts";

describe("multi-user scoped tokens & RBAC isolation", () => {
  const root = mkdtempSync(join(tmpdir(), "pralite-users-"));
  const homeDir = join(root, "home");
  const wsDir = join(root, "ws");
  const masterToken = "master-secret-token-1234567890";
  let h: Harness;
  let asst: Assistant;
  let srv: ReturnType<typeof serve>;
  let baseUrl = "";

  let budiToken = "";
  let collabToken = "";
  let ownerItemId = "";
  let groupAItemId = "";
  let groupBItemId = "";

  const req = (path: string, opts: { method?: string; token?: string; body?: unknown } = {}) =>
    fetch(`${baseUrl}${path}`, {
      method: opts.method ?? "GET",
      headers: {
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });

  beforeAll(() => {
    mkdirSync(homeDir, { recursive: true });
    mkdirSync(wsDir, { recursive: true });
    const cfg = loadConfig(wsDir, {
      homeDir,
      port: 0,
      gateway: { host: "127.0.0.1", token: masterToken, allowedHosts: [], trustProxy: true },
    });
    // Siapkan DB asisten terlebih dahulu
    asst = new Assistant(loadConfig(assistantHome(cfg), { homeDir }));
    ownerItemId = asst.items.addTodo({ title: "Todo rahasia owner" }).id;
    groupAItemId = asst.items.addTodo({ title: "Todo Grup A", chatId: "wa:111@g.us" }).id;
    groupBItemId = asst.items.addTodo({ title: "Todo Grup B", chatId: "wa:222@g.us" }).id;

    h = new Harness(cfg);
    h.memory.add("user", "Owner tinggal di Jakarta");
    srv = serve(h, 0, "127.0.0.1");
    baseUrl = `http://127.0.0.1:${srv.port}`;

    budiToken = createUser(homeDir, {
      id: "budi",
      name: "Budi Santoso",
      role: "member",
      scopes: { personalSpace: true, groups: ["111"] },
    }).token;

    collabToken = createUser(homeDir, {
      id: "dev1",
      name: "Dev Kolaborator",
      role: "collaborator",
      scopes: { personalSpace: false, groups: [], goals: true },
    }).token;
  });

  afterAll(() => {
    srv?.stop(true);
    h?.stop();
    asst?.close();
    rmSync(root, { recursive: true, force: true });
  });

  test("buildPairingUri menghasilkan URI pralite://connect yang valid", () => {
    const uri = buildPairingUri({
      url: "https://pralite.example.com/",
      token: budiToken,
      name: "Budi",
      cfClientId: "cf-id",
      cfClientSecret: "cf-sec",
    });
    const parsed = new URL(uri);
    expect(parsed.protocol).toBe("pralite:");
    expect(parsed.searchParams.get("url")).toBe("https://pralite.example.com");
    expect(parsed.searchParams.get("token")).toBe(budiToken);
    expect(parsed.searchParams.get("cfId")).toBe("cf-id");
    expect(parsed.searchParams.get("cfSecret")).toBe("cf-sec");
  });

  test("GET /api/me mengembalikan identitas & scope yang benar untuk owner, member, dan collaborator", async () => {
    const rOwner = await req("/api/me", { token: masterToken });
    expect(rOwner.status).toBe(200);
    const ownerMe = (await rOwner.json()) as any;
    expect(ownerMe.role).toBe("owner");
    expect(ownerMe.scopes.goals).toBe(true);
    expect(ownerMe.scopes.system).toBe(true);

    const rBudi = await req("/api/me", { token: budiToken });
    expect(rBudi.status).toBe(200);
    const budiMe = (await rBudi.json()) as any;
    expect(budiMe.id).toBe("budi");
    expect(budiMe.role).toBe("member");
    expect(budiMe.scopes.personalSpace).toBe(true);
    expect(budiMe.scopes.groups.map((g: any) => g.id)).toEqual(["wa:111@g.us"]);
    expect(budiMe.scopes.goals).toBe(false);
    expect(budiMe.scopes.system).toBe(false);

    const rCollab = await req("/api/me", { token: collabToken });
    expect(rCollab.status).toBe(200);
    const collabMe = (await rCollab.json()) as any;
    expect(collabMe.role).toBe("collaborator");
    expect(collabMe.scopes.goals).toBe(true);
    expect(collabMe.scopes.personalSpace).toBe(false);
  });

  test("member diblokir (403) pada endpoint goals, workspace fs/git, usage, system, dan manajemen user", async () => {
    for (const path of [
      "/api/state",
      "/api/usage/report",
      "/api/usage/quota",
      "/api/channels",
      "/api/system/info",
      "/api/fs/info",
      "/api/git/changes",
      "/api/users",
      "/api/assistant/delegations",
      "/api/web/keys",
      "/api/providers/login",
      "/api/providers/chatgpt/login",
    ]) {
      const res = await req(path, { token: budiToken });
      expect(res.status).toBe(403);
    }
    // key & login provider hanya boleh diubah pemilik (kolaborator pun tidak)
    for (const token of [budiToken, collabToken]) {
      for (const [path, body] of [
        ["/api/web/keys", { id: "brave", op: "save", key: "BSA-penyusup" }],
        ["/api/web/keys", { id: "brave", op: "clear" }],
        ["/api/providers/opencode-go/login", { op: "key", key: "key-penyusup" }],
        ["/api/providers/chatgpt/login", { op: "logout" }],
        ["/api/whatsapp/limits", { groups: { "111@g.us": 0 } }],
      ] as const) {
        const res = await req(path, { token, method: "POST", body });
        expect(res.status).toBe(403);
      }
    }
  });

  test("collaborator dengan scope goals=true bisa akses /api/state tapi tetap 403 di /api/fs/info & /api/users", async () => {
    expect((await req("/api/state", { token: collabToken })).status).toBe(200);
    expect((await req("/api/fs/info", { token: collabToken })).status).toBe(403);
    expect((await req("/api/users", { token: collabToken })).status).toBe(403);
    expect((await req("/api/system/info", { token: collabToken })).status).toBe(403);
  });

  test("isolasi item & ruang pribadi/grup: Budi hanya melihat item usr:budi + wa:111@g.us, bukan owner atau wa:222@g.us", async () => {
    // Budi membuat todo pribadi (otomatis ke chat_id = usr:budi)
    const createRes = await req("/api/assistant/items", {
      method: "POST",
      token: budiToken,
      body: { op: "create", kind: "todo", title: "Todo pribadi Budi" },
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as any;
    expect(created.chat_id).toBe(userChatId("budi"));

    // Budi melihat itemnya + Grup A, tapi TIDAK melihat ownerItemId maupun groupBItemId
    const listRes = await req("/api/assistant/items", { token: budiToken });
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as any;
    const ids = list.todos.map((t: any) => t.id);
    expect(ids).toContain(created.id);
    expect(ids).toContain(groupAItemId);
    expect(ids).not.toContain(ownerItemId);
    expect(ids).not.toContain(groupBItemId);

    // Budi dilarang mengubah item milik owner atau Grup B
    expect(
      (await req("/api/assistant/items", { method: "POST", token: budiToken, body: { op: "done", id: ownerItemId } })).status,
    ).toBe(403);
    expect(
      (await req("/api/assistant/items", { method: "POST", token: budiToken, body: { op: "done", id: groupBItemId } })).status,
    ).toBe(403);
    // Budi boleh menandai selesai item Grup A yang diizinkan
    expect(
      (await req("/api/assistant/items", { method: "POST", token: budiToken, body: { op: "done", id: groupAItemId } })).status,
    ).toBe(200);
  });

  test("isolasi chatSend & memori: Budi hanya bisa kirim ke usr:budi/wa:111@g.us dan memori terpisah dari owner", async () => {
    expect(
      (await req("/api/chat/send", { method: "POST", token: budiToken, body: { chat_id: "usr:budi", text: "Halo asisten" } })).status,
    ).toBe(201);
    expect(
      (await req("/api/chat/send", { method: "POST", token: budiToken, body: { chat_id: "wa:111@g.us", text: "Halo grup" } })).status,
    ).toBe(201);
    expect(
      (await req("/api/chat/send", { method: "POST", token: budiToken, body: { chat_id: "web", text: "Coba nyusup" } })).status,
    ).toBe(403);
    expect(
      (await req("/api/chat/send", { method: "POST", token: budiToken, body: { chat_id: "wa:222@g.us", text: "Coba grup lain" } })).status,
    ).toBe(403);

    // Memori Budi terpisah di ~/.pralite/users/budi/USER.md, tidak pernah bocor USER.md owner
    const memAdd = await req("/api/memory", {
      method: "POST",
      token: budiToken,
      body: { target: "user", text: "Budi suka kopi hitam" },
    });
    expect(memAdd.status).toBe(200);

    const memGet = await req("/api/memory", { token: budiToken });
    const budiMem = (await memGet.json()) as any;
    expect(budiMem.entries.user).toEqual(["Budi suka kopi hitam"]);
    expect(budiMem.entries.user).not.toContain("Owner tinggal di Jakarta");

    const budiFile = join(homeDir, "users", "budi", "USER.md");
    expect(existsSync(budiFile)).toBe(true);
    expect(readFileSync(budiFile, "utf8")).toContain("Budi suka kopi hitam");
    expect(readFileSync(join(homeDir, "USER.md"), "utf8")).not.toContain("Budi suka kopi hitam");
  });

  test("POST /api/pair menghasilkan pairing URI + qrSvg untuk owner, ditolak (403) untuk member", async () => {
    const rOwner = await req("/api/pair", {
      method: "POST",
      token: masterToken,
      body: { url: "https://pralite.evannave.site", name: "Pralite Prod" },
    });
    expect(rOwner.status).toBe(200);
    const data = (await rOwner.json()) as any;
    expect(data.uri).toContain("pralite://connect?");
    expect(data.uri).toContain("https%3A%2F%2Fpralite.evannave.site");
    expect(data.qrSvg).toContain("<svg");

    const rBudi = await req("/api/pair", {
      method: "POST",
      token: budiToken,
      body: { url: "https://pralite.evannave.site" },
    });
    expect(rBudi.status).toBe(403);
  });

  test("rotate & revoke token mencabut akses lama seketika", async () => {
    const oldToken = budiToken;
    const rotated = rotateUserToken(homeDir, "budi");
    budiToken = rotated.token;

    expect((await req("/api/me", { token: oldToken })).status).toBe(401);
    expect((await req("/api/me", { token: budiToken })).status).toBe(200);

    revokeUser(homeDir, "budi");
    expect((await req("/api/me", { token: budiToken })).status).toBe(401);
  });
});
