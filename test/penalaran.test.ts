// Penalaran model (reasoning) disimpan dan dikirim balik di langkah berikutnya, tapi hanya ke model yang menulisnya.
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuthStore } from "../src/providers/auth-store.ts";
import { ChatgptProvider } from "../src/providers/chatgpt.ts";
import { OpencodeGoProvider } from "../src/providers/opencode-go.ts";
import type { ChatResponse, Msg } from "../src/providers/types.ts";

const realFetch = globalThis.fetch;
const dirs: string[] = [];
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const d of dirs.splice(0)) try { rmSync(d, { recursive: true, force: true }); } catch {}
});
const store = () => {
  const d = mkdtempSync(join(tmpdir(), "pralite-nalar-"));
  dirs.push(d);
  const s = new AuthStore(join(d, "auth.json"));
  s.update((a: any) => {
    a.opencodeGo = { key: "k" };
    a.chatgpt = { clientId: "c", access: "a", refresh: "r", idToken: "", expiresAt: Date.now() + 9e6, scope: "", sub: "s" };
  });
  return s;
};

const sse = (items: any[]) =>
  new Response([...items.map((item) => ({ type: "response.output_item.done", item })), { type: "response.completed", response: { usage: { input_tokens: 5, output_tokens: 2 } } }].map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""));
const think = (id: string) => ({ type: "reasoning", id: `rs_${id}`, summary: [], encrypted_content: `enc-${id}` });
const fn = (id: string) => ({ type: "function_call", id: `fc_${id}`, call_id: id, name: "cek", arguments: "{}" });
const tools = [{ name: "cek", description: "", parameters: {} }];

/** satu giliran palsu; mencatat URL & body yang dikirim */
function server(reply: (body: any, url: string) => Response) {
  const sent: { url: string; body: any }[] = [];
  globalThis.fetch = (async (url: any, init: any) => {
    if (String(url).endsWith("/models")) return Response.json({ data: [{ id: "resp-1", recommended_api: "responses" }, { id: "chat-1", recommended_api: "chat-completions" }, { id: "chat-2" }] });
    const body = JSON.parse(init.body);
    sent.push({ url: String(url), body });
    return reply(body, String(url));
  }) as any;
  return sent;
}
/** riwayat setelah giliran `r`: jawaban model + hasil tool-nya */
const after = (r: ChatResponse): Msg[] => [
  { role: "user", content: "mulai" },
  { role: "assistant", content: r.text, toolCalls: r.toolCalls, ...(r.raw ? { raw: JSON.parse(JSON.stringify(r.raw)) } : {}) },
  ...r.toolCalls.map((c): Msg => ({ role: "tool", toolCallId: c.id, name: c.name, content: "ok" })),
];
const ask = (messages: Msg[], model?: string) => ({ system: "s", messages, tools, sessionId: "x", ...(model ? { model } : {}) });
const first: Msg[] = [{ role: "user", content: "mulai" }];

describe("penalaran antar langkah", () => {
  test("ChatGPT: item penalaran dikirim balik di posisi aslinya, tanpa id", async () => {
    const sent = server(() => sse([think("1"), fn("a"), think("2"), fn("b")]));
    const p = new ChatgptProvider(store(), "gpt-x");
    const r = await p.chat(ask(first));
    expect(sent[0]!.body).toMatchObject({ include: ["reasoning.encrypted_content"], store: false });
    await p.chat(ask(after(r)));
    expect(sent[1]!.body.input.slice(1, 5)).toEqual([
      { type: "reasoning", summary: [], encrypted_content: "enc-1" },
      { type: "function_call", call_id: "a", name: "cek", arguments: "{}" },
      { type: "reasoning", summary: [], encrypted_content: "enc-2" },
      { type: "function_call", call_id: "b", name: "cek", arguments: "{}" },
    ]);
    // ganti model atau pindah provider: penalaran milik model lain tidak ikut, tool call-nya tetap ada
    await p.chat(ask(after(r), "gpt-y"));
    expect(sent[2]!.body.input.map((x: any) => x.type ?? x.role)).toEqual(["user", "function_call", "function_call", "function_call_output", "function_call_output"]);
    expect(JSON.stringify(OpencodeGoProvider.toWire("s", after(r), true, "gpt-x"))).not.toContain("enc-");
  });

  test("OpenCode Go: SubQ lewat Responses API, model lain lewat chat/completions dengan reasoning_content", async () => {
    const sent = server((_b, url) =>
      url.endsWith("/responses") ? sse([think("1"), fn("a")])
        : Response.json({ choices: [{ message: { content: "", reasoning_content: "pikir dulu", tool_calls: [{ id: "a", function: { name: "cek", arguments: "{}" } }] } }] }));
    const p = new OpencodeGoProvider(store(), "chat-1", "http://x/openai/v1");
    const viaResponses = await p.chat(ask(first, "resp-1"));
    await p.chat(ask(after(viaResponses), "resp-1"));
    expect(sent.map((s) => s.url)).toEqual(["http://x/openai/v1/responses", "http://x/openai/v1/responses"]);
    expect(sent[1]!.body.input[1]).toEqual({ type: "reasoning", summary: [], encrypted_content: "enc-1" });

    const r = await p.chat(ask(first));
    await p.chat(ask(after(r)));
    expect(sent[3]).toMatchObject({ url: "http://x/openai/v1/chat/completions", body: { messages: [{}, {}, { role: "assistant", reasoning_content: "pikir dulu" }, {}] } });
    await p.chat(ask(after(r), "chat-2"));
    expect(sent[4]!.body.messages[2]).not.toHaveProperty("reasoning_content");
  });

  test("ditolak server → dikirim tanpa penalaran, dan tidak dicoba lagi kalau memang soal itu", async () => {
    let why = "encrypted_content tidak sah";
    const sent = server((b) => (b.include ? new Response(why, { status: 400 }) : sse([fn("a")])));
    const p = new ChatgptProvider(store(), "gpt-x");
    expect((await p.chat(ask(first))).toolCalls).toHaveLength(1);
    await p.chat(ask(first));
    expect(sent.map((s) => !!s.body.include)).toEqual([true, false, false]);
    // penolakan yang tidak jelas sebabnya: jangan langsung menyerah
    why = "bad request";
    const q = new ChatgptProvider(store(), "gpt-x");
    sent.length = 0;
    for (let i = 0; i < 4; i++) await q.chat(ask(first));
    expect(sent.map((s) => !!s.body.include)).toEqual([true, false, true, false, true, false, false]);
  });

  test("400 yang bukan karena penalaran tetap dilaporkan apa adanya", async () => {
    server(() => new Response("konteks terlalu panjang", { status: 400 }));
    await expect(new ChatgptProvider(store(), "gpt-x").chat(ask(first))).rejects.toMatchObject({ kind: "fatal", message: expect.stringContaining("konteks terlalu panjang") });
  });

  test("daftar model tidak bisa diambil → tetap jalan lewat chat/completions", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (u: any) => { urls.push(String(u)); return String(u).endsWith("/models") ? new Response("", { status: 503 }) : Response.json({ choices: [{ message: { content: "ok" } }] }); }) as any;
    const p = new OpencodeGoProvider(store(), "resp-1", "http://x/openai/v1");
    expect((await p.chat(ask(first))).text).toBe("ok");
    expect((await p.chat(ask(first))).text).toBe("ok");
    expect(urls.filter((u) => u.endsWith("/models"))).toHaveLength(1);
    expect(urls.at(-1)).toEndWith("/chat/completions");
  });
});
