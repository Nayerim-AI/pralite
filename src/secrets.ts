/**
 * Mengenali rahasia (password, PIN, OTP, token, API key) di teks bebas.
 *
 * - `redactSecrets` menyensor nilainya; dipakai untuk catatan grup, log layanan, dan keluaran cron.
 * - `hasSecret` hanya menjawab ya/tidak; dipakai sebelum menulis ke memori, yang ikut terkirim ke model di setiap percakapan.
 *
 * Ini jaring pengaman, bukan jaminan: rahasia yang ditulis tanpa petunjuk apa pun ("ingat ya: kopi1234") tidak bisa dikenali.
 */

/** kata kunci + nilai yang mengandung angka ("kode OTP ku: 367912", 'password saya "abc123"') */
const SECRET_RE = /\b((?:otp|pin|password|passwd|pass|pw|sandi|kata\s*sandi|token|kode(?:\s+(?:otp|verifikasi|akses|keamanan))?)(?:nya|ku|mu)?)\b((?:\s*(?:ku|saya|nya|gua|gw|aku|kamu|lu|mu))?\s*(?:adalah|:|=|is)?\s*)(["'“”]?)(?=[^\s"'“”]*\d)([^\s"'“”]{4,})/giu;
/** prefix API key / token mentah yang umum (oc_sk_…, sk-…, ghp_…, AIza…, JWT, dll.) tanpa butuh kata kunci */
const RAW_TOKEN_RE = /\b(?:oc_sk_[A-Za-z0-9_-]{12,}|sk-(?:ant-|proj-|live-|svcacct-)?[A-Za-z0-9_-]{20,}|(?:ghp|gho|ghu|ghs|glpat|xoxb|xoxp|xapp)[-_][A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g;

export function redactSecrets(text: string): string {
  return text
    .replace(SECRET_RE, (_m, k, mid, q) => `${k}${mid}${q}[disensor]`)
    .replace(RAW_TOKEN_RE, "[disensor]");
}

const FORMATS = [
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{20,}/i,
  /\w+:\/\/[^\s/:@*<]+:(?![*<$])[^\s/@]{3,}@/,
];
const PASS = String.raw`(?:password|passwd|passphrase|pass|pw|sandi)(?:nya|ku|mu)?`;
const KEY = String.raw`(?:secret|token|api ?key|access ?key|private ?key|kredensial|credential)(?:nya|ku|mu)?`;
/** kata biasa di antara kata kunci dan nilainya: "password wifi rumah kopi1234" */
const FILLER = String.raw`(?:\s+[^\s\d:=]+){0,3}`;
const PLACE = String.raw`(?:\s+(?:wi-?fi|router|email|akun|login|server|db|database|admin|root|user|hp|laptop|rumah|kantor))*`;
const LABELED = [
  // "password wifi: kopi1234", "sandi = 12345678"
  new RegExp(String.raw`\b${PASS}${FILLER}\s*[:=]\s*["']?(?![*<$])(?=\S*\d)\S{4,}`, "i"),
  // "token: abc123"; angka polos bukan token ("batas token: 2000")
  new RegExp(String.raw`\b${KEY}${FILLER}\s*[:=]\s*["']?(?![*<$])(?=\S*\d)(?=\S*[a-z])\S{4,}`, "i"),
  // nilai tanpa angka hanya kalau berdiri sendiri: "password: rahasia", bukan "token: lihat halaman pengaturan"
  new RegExp(String.raw`\b(?:${PASS}|${KEY})${PLACE}\s*[:=]\s*["']?(?![*<$])(?=\S*[a-z])[^\s"',;]{4,}["']?\s*(?:$|[\n,;])`, "i"),
  // tanpa titik dua: "password wifi kopi1234"; "90hari" bukan password
  new RegExp(String.raw`\b${PASS}${FILLER}\s+["']?(?!\d+[a-z]+\b)(?=\S*\d)(?=\S*[a-z])\S{6,}`, "i"),
  /\b(?:pin|otp|cvv|cvc)(?:nya|ku|mu)?(?:\s+[^\s\d:=]+){0,2}\s*[:=]?\s*["']?\d{3,8}\b/i,
];

export function hasSecret(text: string): boolean {
  if (text.search(RAW_TOKEN_RE) >= 0 || FORMATS.some((re) => re.test(text))) return true;
  // "wifi_password=…" → garis bawah dianggap spasi supaya kata kuncinya terlihat
  const words = text.replace(/_/g, " ");
  return LABELED.some((re) => re.test(words));
}
