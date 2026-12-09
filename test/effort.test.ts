import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import { Harness } from "../src/harness.ts";
import { loadProfile, updateProfileModels, validateProfile } from "../src/profiles.ts";
import { AuthStore } from "../src/providers/auth-store.ts";
import { ChatgptProvider } from "../src/providers/chatgpt.ts";
import { FailoverProvider, parseEffort, type ChatRequest, type ChatResponse, type Provider } from "../src/providers/index.ts";
import { OpencodeGoProvider } from "../src/providers/opencode-go.ts";

const dirs: string[] = [];
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});
function tmp() {
  const d = mkdtempSync(join(tmpdir(), "pralite-eff-"));
  dirs.push(d);
  return d;
}
const req = (over: Partial<ChatRequest> = {}): ChatRequest => ({ system: "s", messages: [{ role: "user", content: "hai" }], tools: [], sessionId: "t", ...over });

/** tangkap body request lalu gagalkan (isi respons tidak penting di sini) */
function captureFetch() {
  const bodies: any[] = [];
  globalThis.fetch = (async (_url: any, init: any) => {
    bodies.push(JSON.parse(init.body));
    throw new Error("stop");
  }) as any;
  return bodies;
}

class Spy implements Provider {
  name = "mock";
  model = "m1";
  seen: (string | undefined)[] = [];
  available() { return true; }
  async chat(r: ChatRequest): Promise<ChatResponse> {
    this.seen.push(r.effort);
    return { text: "ok", toolCalls: [], usage: { input: 1, output: 1 } };
  }
}

describe("effort", () => {
  test("parseEffort: nilai valid, default, dan salah ketik", () => {
    expect(parseEffort("xhigh")).toBe("xhigh");
    expect(parseEffort("default")).toBeUndefined();
    expect(parseEffort(null)).toBeUndefined();
    expect(() => parseEffort("tinggi", "provider.chatgpt.effort")).toThrow(/provider.chatgpt.effort tidak valid/);
  });

  test("ChatGPT mengirim reasoning.effort hanya kalau diatur; max → xhigh", async () => {
    const d = tmp();
    const store = new AuthStore(join(d, "auth.json"));
    store.update((a) => (a.chatgpt = { access: "x", refresh: "r", idToken: "i", expiresAt: Date.now() + 3_600_000, clientId: "c", scope: "", model: "gpt-x" } as any));
    const bodies = captureFetch();
    await new ChatgptProvider(store).chat(req()).catch(() => {});
    await new ChatgptProvider(store, undefined, undefined, "high").chat(req()).catch(() => {});
    await new ChatgptProvider(store, undefined, undefined, "high").chat(req({ effort: "max" })).catch(() => {});
    expect(bodies[0].reasoning).toBeUndefined();
    expect(bodies[1].reasoning).toEqual({ effort: "high" });
    expect(bodies[2].reasoning).toEqual({ effort: "xhigh" });
  });

  test("OpenCode Go mengirim reasoning_effort; xhigh/max → high", async () => {
    const d = tmp();
    const store = new AuthStore(join(d, "auth.json"));
    store.update((a) => (a.opencodeGo = { key: "k" }));
    const bodies = captureFetch();
    const p = new OpencodeGoProvider(store, "kimi", "https://example.invalid/openai/v1");
    await p.chat(req()).catch(() => {});
    await p.chat(req({ effort: "low" })).catch(() => {});
    await p.chat(req({ effort: "max" })).catch(() => {});
    expect(bodies[0].reasoning_effort).toBeUndefined();
    expect(bodies[1].reasoning_effort).toBe("low");
    expect(bodies[2].reasoning_effort).toBe("high");
  });

  test("failover: effort request > effort global > effort provider", async () => {
    const spy = new Spy();
    const f = new FailoverProvider([spy], 0);
    await f.chat(req());
    f.effort = "low";
    await f.chat(req());
    await f.chat(req({ effort: "max" }));
    expect(spy.seen).toEqual([undefined, "low", "max"]);
  });

  test("config: salah ketik effort ditolak saat load", () => {
    const d = tmp();
    writeFileSync(join(d, "pralite.config.json"), JSON.stringify({ provider: { chatgpt: { effort: "tinggi" } } }));
    expect(() => loadConfig(d, { homeDir: join(d, "home"), authFile: join(d, "auth.json") })).toThrow(/provider.chatgpt.effort/);
    writeFileSync(join(d, "pralite.config.json"), JSON.stringify({ provider: { chatgpt: { effort: "medium" } } }));
    const cfg = loadConfig(d, { homeDir: join(d, "home"), authFile: join(d, "auth.json") });
    expect(cfg.provider.chatgpt.effort).toBe("medium");
    expect(cfg.provider.claude.effort).toBe("high");
  });

  test("profile: effort divalidasi, bisa diatur dan dihapus", () => {
    const d = tmp();
    const cfg = loadConfig(d, { homeDir: join(d, "home"), authFile: join(d, "auth.json") });
    expect(() => validateProfile("x", { effort: "super" })).toThrow(/effort tidak valid/);
    expect(updateProfileModels(cfg, "coder", { effort: "xhigh" }).effort).toBe("xhigh");
    expect(loadProfile(cfg, "coder").effort).toBe("xhigh");
    expect(updateProfileModels(cfg, "coder", { effort: null }).effort).toBeUndefined();
  });

  test("harness: effort global disimpan di settings.json dan dimuat ulang", () => {
    const d = tmp();
    mkdirSync(join(d, "ws"));
    const cfg = loadConfig(join(d, "ws"), { homeDir: join(d, "home"), authFile: join(d, "auth.json"), provider: { order: ["mock"] } as any });
    const h = new Harness(cfg, { providers: { mock: new Spy() } });
    try {
      h.setEffort("medium");
      expect(h.state().effort).toBe("medium");
      expect(JSON.parse(readFileSync(join(cfg.dataDir, "settings.json"), "utf8")).effort).toBe("medium");
      expect(() => h.setEffort("ultra")).toThrow();
      h.setEffort(null);
      expect(h.state().effort).toBeNull();
    } finally {
      h.stop?.();
      h.db?.close?.();
    }
  });
});
