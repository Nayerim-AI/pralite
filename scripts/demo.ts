/**
 * Demo tanpa API key: provider palsu yang "berpikir" pelan supaya dashboard terlihat hidup.
 *   bun run scripts/demo.ts   → http://127.0.0.1:18799
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.ts";
import { serve } from "../src/gateway.ts";
import { Harness } from "../src/harness.ts";
import type { ChatRequest, ChatResponse, Msg, Provider } from "../src/providers/types.ts";

let n = 0;
const call = (name: string, args: object) => ({ id: `c${++n}`, name, args: JSON.stringify(args) });
const res = (text: string, toolCalls: any[] = []): ChatResponse => ({ text, toolCalls, usage: { input: 300 + Math.round(Math.random() * 200), cacheRead: 1500 + Math.round(Math.random() * 600), cacheWrite: 0, output: 150 } });

class DemoProvider implements Provider {
  name = "demo";
  model = "demo-agent";
  available() { return true; }
  async chat(req: ChatRequest): Promise<ChatResponse> {
    await Bun.sleep(900);
    const mode = /Mode: (\w+)/.exec(req.system)?.[1];
    const ms = req.messages;
    const tools = ms.filter((m): m is Extract<Msg, { role: "tool" }> => m.role === "tool");
    if (!req.tools.length) return res("ringkasan");
    if (mode === "plan") {
      const plan = ["Rancang struktur file", "Tulis modul utama", "Tulis test", "Dokumentasi README"];
      if (tools.length < plan.length) {
        const prev = tools.length ? JSON.parse(tools[tools.length - 1].content).id : undefined;
        return res(tools.length ? "" : "Saya pecah goal jadi 4 bead.", [call("bead_create", { title: plan[tools.length], description: `Kriteria: ${plan[tools.length]} selesai`, ...(prev ? { blocked_by: [prev] } : {}) })]);
      }
      return res("Rencana siap: 4 bead berurutan.");
    }
    if (mode === "work") {
      const m = /## BEAD AKTIF (\S+)\n(.*)/.exec(req.system)!;
      const file = `out/${m[1].replace(/\W/g, "_")}.md`;
      const step = tools.length;
      if (step === 0) return res("Melihat isi workspace dulu.", [call("list_dir", { path: "." })]);
      if (step === 1) return res("Menulis hasil.", [call("write_file", { path: file, content: `# ${m[2]}\n\nDikerjakan oleh demo agent.\n` })]);
      if (step === 2) return res("Mencatat progres.", [call("bead_update", { id: m[1], note: `menulis ${file}` }), ...(Math.random() < 0.5 ? [call("memory_add", { target: "project", text: `Hasil bead disimpan di folder out/ (${m[1]})` })] : [])]);
      if (step <= 4) return res("Verifikasi.", [call("read_file", { path: file })]);
      if (!tools.some((t) => t.name === "bead_close")) return res("", [call("bead_close", { id: m[1], reason: `${file} dibuat & diverifikasi` })]);
      return res("Bead selesai.");
    }
    if (mode === "review") return res("", [call("goal_complete", { met: true, reason: "Semua bead closed dan file out/ lengkap." })]);
    return res("ok");
  }
}

const dir = mkdtempSync(join(tmpdir(), "pralite-demo-"));
// homeDir sementara: USER.md & profile global milik user tidak tersentuh demo
const cfg = loadConfig(dir, { provider: { order: ["mock"] } as any, port: 18799, homeDir: join(dir, "home"), authFile: join(dir, "auth.json") });
const h = new Harness(cfg, { providers: { mock: new DemoProvider() } });
h.memory.add("user", "User lebih suka jawaban singkat dalam bahasa Indonesia");
h.start();
const s = serve(h, cfg.port);
h.goals.create({ title: "Buat modul contoh dengan test dan README", criteria: "Semua file di out/ ada dan terverifikasi" });
h.followups.schedule({ dueAt: Date.now() + 30 * 60_000, note: "Cek apakah CI hijau", by: "user" });
console.log(`demo → http://${s.hostname}:${s.port}  (workspace ${dir})`);
