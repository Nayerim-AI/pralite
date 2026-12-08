/** Halaman login mandiri (tanpa asset eksternal) untuk PIN & token gateway. */
export function renderLoginPage(opts: { pinEnabled: boolean; tokenEnabled: boolean; workspace: string }): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const wsName = opts.workspace.split(/[\\/]/).filter(Boolean).pop() || opts.workspace;
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <title>Masuk · Pralite</title>
  <style>
    :root {
      --bg: #0e0f0f;
      --s1: #151717;
      --s2: #1b1e1d;
      --line: #262a29;
      --line-2: #3a403e;
      --text: #d9dedb;
      --muted: #8a938f;
      --green: #7ee2a8;
      --amber: #e8b35a;
      --red: #f07a7a;
      --mono: "JetBrains Mono", "Cascadia Code", "Fira Code", ui-monospace, Menlo, Consolas, monospace;
      color-scheme: dark;
    }
    * { box-sizing: border-box; }
    html, body { height: 100%; }
    body {
      margin: 0;
      min-height: 100vh;
      min-height: 100svh;
      display: grid;
      place-items: center;
      padding: 24px 16px;
      background: radial-gradient(ellipse at 50% 0%, rgba(126, 226, 168, 0.06), transparent 60%), var(--bg);
      color: var(--text);
      font: 13px/1.5 var(--mono);
    }
    main { width: 100%; max-width: 380px; }
    .head { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 14px; }
    .brand { color: var(--green); font-size: 16px; font-weight: 700; letter-spacing: .02em; }
    .ws { color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 220px; }
    .card { border: 1px solid var(--line-2); background: var(--s1); padding: 24px; }
    h1 { margin: 0 0 6px; font-size: 17px; }
    .sub { margin: 0 0 20px; color: var(--muted); font-size: 12px; }
    label { display: block; margin-bottom: 6px; color: var(--muted); font-size: 11px; letter-spacing: .08em; text-transform: uppercase; }
    .field { position: relative; }
    input {
      width: 100%;
      min-height: 46px;
      padding: 10px 64px 10px 12px;
      background: var(--bg);
      border: 1px solid var(--line-2);
      color: var(--text);
      font: inherit;
      font-size: 16px;
      letter-spacing: 0.14em;
      outline: none;
    }
    input.token-in { letter-spacing: 0; font-size: 13px; }
    input:focus { border-color: var(--green); }
    input[aria-invalid="true"] { border-color: var(--red); }
    button { font: inherit; color: inherit; cursor: pointer; }
    .reveal {
      position: absolute;
      right: 4px;
      top: 4px;
      min-width: 52px;
      min-height: 38px;
      padding: 0 8px;
      background: transparent;
      border: 0;
      color: var(--muted);
      font-size: 11.5px;
    }
    .reveal:hover { color: var(--green); }
    .err { min-height: 22px; margin: 10px 0 8px; color: var(--red); font-size: 12px; }
    .submit {
      width: 100%;
      min-height: 44px;
      background: var(--green);
      color: var(--bg);
      border: 1px solid var(--green);
      font-weight: 700;
    }
    .submit:disabled { opacity: .55; cursor: wait; }
    .switch {
      display: block;
      width: 100%;
      min-height: 38px;
      margin-top: 10px;
      background: none;
      border: 1px dashed var(--line-2);
      color: var(--muted);
      font-size: 12px;
    }
    .switch:hover { color: var(--text); border-color: var(--muted); }
    .note { margin: 14px 0 0; color: var(--muted); font-size: 11.5px; line-height: 1.5; }
    .note code { color: var(--text); background: var(--s2); padding: 1px 4px; }
    .hidden { display: none; }
  </style>
</head>
<body>
  <main>
    <div class="head">
      <strong class="brand">pralite</strong>
      <span class="ws" title="${esc(opts.workspace)}">${esc(wsName)}</span>
    </div>
    <section class="card">
      <h1>Masuk ke Dashboard</h1>
      <p class="sub" id="sub">${opts.pinEnabled ? "Masukkan PIN 4–12 digit untuk membuka sesi." : "PIN belum diatur. Masuk dengan token gateway dulu."}</p>
      <form id="loginForm">
        <label id="credLabel" for="secret">${opts.pinEnabled ? "PIN" : "Token Gateway"}</label>
        <div class="field">
          <input id="secret" autocomplete="current-password" autocapitalize="none" spellcheck="false" required autofocus aria-describedby="err" />
          <button type="button" class="reveal" id="reveal" aria-pressed="false">lihat</button>
        </div>
        <div class="err" id="err" role="alert" aria-live="polite"></div>
        <button type="submit" class="submit" id="submitBtn">Masuk</button>
        <button type="button" class="switch ${opts.pinEnabled && opts.tokenEnabled ? "" : "hidden"}" id="modeBtn"></button>
      </form>
      <p class="note" id="note">${
        opts.pinEnabled
          ? "Sesi tersimpan aman lewat cookie HttpOnly."
          : "Untuk mengaktifkan login PIN: jalankan <code>bun src/cli.ts pin set</code> atau atur lewat tombol PIN setelah masuk."
      }</p>
      <noscript><p class="err">Aktifkan JavaScript untuk masuk ke Pralite.</p></noscript>
    </section>
  </main>
  <script>
    const PIN_ENABLED = ${JSON.stringify(opts.pinEnabled)};
    const TOKEN_ENABLED = ${JSON.stringify(opts.tokenEnabled)};
    let pinMode = PIN_ENABLED;
    let busy = false;
    let lockTimer = null;

    const form = document.getElementById("loginForm");
    const inp = document.getElementById("secret");
    const lbl = document.getElementById("credLabel");
    const sub = document.getElementById("sub");
    const err = document.getElementById("err");
    const btn = document.getElementById("submitBtn");
    const reveal = document.getElementById("reveal");
    const modeBtn = document.getElementById("modeBtn");
    const note = document.getElementById("note");

    function applyMode() {
      clearInterval(lockTimer);
      inp.value = "";
      inp.type = "password";
      inp.removeAttribute("aria-invalid");
      reveal.textContent = "lihat";
      reveal.setAttribute("aria-pressed", "false");
      err.textContent = "";
      if (pinMode) {
        lbl.textContent = "PIN";
        sub.textContent = "Masukkan PIN 4–12 digit untuk membuka sesi.";
        inp.placeholder = "••••••";
        inp.classList.remove("token-in");
        inp.setAttribute("inputmode", "numeric");
        inp.setAttribute("pattern", "[0-9]{4,12}");
        inp.setAttribute("minlength", "4");
        inp.setAttribute("maxlength", "12");
        if (TOKEN_ENABLED) modeBtn.textContent = "gunakan token gateway";
        note.textContent = "Sesi tersimpan aman lewat cookie HttpOnly.";
      } else {
        lbl.textContent = "Token Gateway";
        sub.textContent = "Tempel token dari .pralite/gateway-token.";
        inp.placeholder = "token gateway";
        inp.classList.add("token-in");
        inp.setAttribute("inputmode", "text");
        inp.removeAttribute("pattern");
        inp.removeAttribute("minlength");
        inp.removeAttribute("maxlength");
        if (PIN_ENABLED) modeBtn.textContent = "gunakan PIN";
        if (!PIN_ENABLED) {
          note.innerHTML = "Untuk mengaktifkan login PIN: jalankan <code>bun src/cli.ts pin set</code> atau atur lewat tombol PIN setelah masuk.";
        }
      }
      inp.focus();
    }

    reveal.onclick = () => {
      if (busy) return;
      const show = inp.type === "password";
      inp.type = show ? "text" : "password";
      reveal.textContent = show ? "tutup" : "lihat";
      reveal.setAttribute("aria-pressed", String(show));
    };

    modeBtn.onclick = () => {
      if (busy) return;
      pinMode = !pinMode;
      applyMode();
    };

    function startCooldown(sec) {
      clearInterval(lockTimer);
      let left = sec;
      const render = () => {
        err.textContent = "Terlalu banyak percobaan. Coba lagi dalam " + left + " detik.";
        if (left <= 0) { clearInterval(lockTimer); err.textContent = ""; }
        left -= 1;
      };
      render();
      lockTimer = setInterval(render, 1000);
    }

    form.onsubmit = async (ev) => {
      ev.preventDefault();
      if (busy) return;
      err.textContent = "";
      inp.removeAttribute("aria-invalid");
      const val = inp.value.trim();
      if (pinMode && !/^\\d{4,12}$/.test(val)) {
        err.textContent = "PIN harus 4–12 digit angka (0–9).";
        inp.setAttribute("aria-invalid", "true");
        inp.focus();
        return;
      }
      if (!pinMode && !val) {
        err.textContent = "Token wajib diisi.";
        inp.setAttribute("aria-invalid", "true");
        inp.focus();
        return;
      }
      busy = true;
      btn.disabled = true;
      btn.textContent = "Memeriksa...";
      try {
        const res = await fetch("/api/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(pinMode ? { pin: val } : { token: val }),
        });
        if (res.ok) {
          location.replace("/" + location.hash);
          return;
        }
        const j = await res.json().catch(() => ({}));
        if (res.status === 429) {
          const ra = Number(res.headers.get("retry-after"));
          startCooldown(Number.isFinite(ra) && ra > 0 ? Math.ceil(ra) : 60);
        } else {
          err.textContent = j.error || (pinMode ? "PIN salah." : "Token salah.");
        }
        inp.setAttribute("aria-invalid", "true");
        inp.value = "";
        inp.focus();
      } catch {
        err.textContent = "Tidak bisa menghubungi server.";
      } finally {
        busy = false;
        btn.disabled = false;
        btn.textContent = "Masuk";
      }
    };

    applyMode();
  </script>
</body>
</html>`;
}
