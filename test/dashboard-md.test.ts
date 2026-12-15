import { describe, expect, test } from "bun:test";
// @ts-ignore — modul JS dashboard (tanpa tipe)
import { esc, md } from "../dashboard/util.js";

describe("markdown dashboard aman", () => {
  test("URL di dalam tautan tidak bisa keluar dari atribut href (XSS)", () => {
    const payload = "[docs](http://a/(http://x/style='animation-name:pulse'/onanimationstart=location='javascript:alert%281%29'//)";
    const html = md(payload);
    // hanya satu tag <a>, tanpa atribut tambahan
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).not.toMatch(/<a [^>]*\son\w+=/i);
    expect(html).not.toMatch(/<a [^>]*\sstyle=/i);
    expect(html).not.toContain("'");
  });

  test("format biasa tetap jalan", () => {
    const html = md("lihat https://bing.com/a?b=1&c=2 dan [BMKG](https://bmkg.go.id) **tebal** `kode https://x.y` *miring*");
    expect(html).toContain('<a href="https://bing.com/a?b=1&amp;c=2"');
    expect(html).toContain('<a href="https://bmkg.go.id" target="_blank" rel="noopener noreferrer">BMKG</a>');
    expect(html).toContain("<code>kode https://x.y</code>");
    expect(html).toContain("<strong>tebal</strong>");
    expect(html).toContain("<em>miring</em>");
    expect(md("<img src=x onerror=alert(1)>")).not.toContain("<img");
    expect(esc(`'"<>&`)).toBe("&#39;&quot;&lt;&gt;&amp;");
  });
});
