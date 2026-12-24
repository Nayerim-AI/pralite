import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthStore } from "../src/providers/auth-store.ts";
import { OpencodeGoProvider } from "../src/providers/opencode-go.ts";
import { ProviderError } from "../src/providers/types.ts";

const realFetch = globalThis.fetch;
const dirs: string[] = [];
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.OPENCODE_API_KEY;
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});

const UPSTREAM = '{"error":{"message":"Upstream request failed: [model_rejected_request] The request could not be processed.","type":"server_error","param":null,"code":"upstream_error"}}';

async function failWith(status: number, body: string) {
  const d = mkdtempSync(join(tmpdir(), "pralite-ocg-"));
  dirs.push(d);
  process.env.OPENCODE_API_KEY = "k";
  globalThis.fetch = (async () => new Response(body, { status })) as any;
  const p = new OpencodeGoProvider(new AuthStore(join(d, "auth.json")), "m1", "http://x/openai/v1");
  try {
    await p.chat({ system: "s", messages: [{ role: "user", content: "hai" }], tools: [], sessionId: "t" });
  } catch (e) {
    return e as ProviderError;
  }
  throw new Error("harusnya gagal");
}

describe("OpenCode Go: error upstream", () => {
  test("400 upstream_error/model_rejected_request = sementara (dicoba ulang & failover)", async () => {
    expect((await failWith(400, UPSTREAM)).kind).toBe("transient");
  });
  test("400 biasa tetap fatal; 429 limit; 401 auth", async () => {
    expect((await failWith(400, '{"error":{"message":"bad param"}}')).kind).toBe("fatal");
    expect((await failWith(429, "{}")).kind).toBe("limit");
    expect((await failWith(401, "{}")).kind).toBe("auth");
  });
  test("model yang sudah dihentikan dikenali, supaya diganti model lain", async () => {
    expect((await failWith(410, '{"type":"error","error":{"type":"ModelDeprecated","message":"Model m1 has been deprecated"}}')).kind).toBe("model");
  });
  test("pesan error memuat konteks request (model, jumlah pesan, ukuran) tanpa isi pesan", async () => {
    const e = await failWith(400, UPSTREAM);
    expect(e.message).toContain("OpenCode Go HTTP 400");
    expect(e.message).toContain("model=m1 pesan=1 alat=0");
    expect(e.message).not.toContain("hai");
  });
});
