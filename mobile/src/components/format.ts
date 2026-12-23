export function fmtUsd(v?: number | null): string {
  if (v == null || !Number.isFinite(v)) return "$0.00";
  if (v > 0 && v < 0.01) return `$${v.toFixed(4)}`;
  return `$${v.toFixed(2)}`;
}

export function fmtTokens(n?: number | null): string {
  if (!n || !Number.isFinite(n)) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function fmtWhen(ms?: number | null): string {
  if (!ms) return "—";
  const d = new Date(ms);
  const now = new Date();
  const hm = d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  const dayDiff = Math.round(
    (new Date(d.toDateString()).getTime() - new Date(now.toDateString()).getTime()) / 86_400_000,
  );
  if (dayDiff === 0) return `Hari ini ${hm}`;
  if (dayDiff === 1) return `Besok ${hm}`;
  if (dayDiff === -1) return `Kemarin ${hm}`;
  return `${d.toLocaleDateString("id-ID", { day: "numeric", month: "short" })} ${hm}`;
}

export function fmtAgo(ms?: number | null): string {
  if (!ms) return "—";
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return "baru saja";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m lalu`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}j lalu`;
  return `${Math.floor(hr / 24)}h lalu`;
}

export const GOAL_STATUS_LABEL: Record<string, string> = {
  active: "berjalan",
  waiting: "menunggu",
  paused: "dijeda",
  done: "selesai",
  failed: "gagal",
  budget_exhausted: "budget habis",
  needs_review: "perlu review",
  cancelled: "dibatalkan",
};

export const CHANNEL_LABEL: Record<string, string> = {
  dashboard: "Dashboard",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  whatsapp_group: "WA Grup",
  discord: "Discord",
  cli: "Terminal",
};
