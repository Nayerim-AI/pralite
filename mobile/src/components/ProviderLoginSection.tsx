import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { LoginProviderId, LoginSession } from "@/api/types";
import { ConfirmButton, PlainHttpNote, SecretForm } from "@/components/fields";
import { ActionButton, Card, SectionLabel, StatusDot } from "@/components/ui";
import { useApi } from "@/hooks/useApi";
import { useActiveServer } from "@/store/servers";
import { colors, spacing } from "@/theme/tokens";

const INFO: Record<LoginProviderId, { name: string; desc: string; placeholder: string; paste?: string; address?: boolean }> = {
  chatgpt: {
    name: "ChatGPT",
    desc: "Pakai langganan ChatGPT",
    placeholder: "http://127.0.0.1:1455/auth/callback?code=…",
    paste: "Setelah disetujui, browser pindah ke alamat 127.0.0.1 yang gagal dimuat. Itu normal: salin seluruh alamatnya dari address bar, lalu tempel di sini.",
  },
  "claude-code": {
    name: "Claude (langganan)",
    desc: "Pakai langganan Claude Pro/Max lewat CLI Claude Code",
    placeholder: "kode dari halaman Claude",
    paste: "Setelah disetujui, halaman Claude menampilkan kode. Salin, lalu tempel di sini.",
  },
  "opencode-go": { name: "OpenCode Go", desc: "API key dari akun OpenCode", placeholder: "API key OpenCode Go" },
  ollama: { name: "Ollama", desc: "Ollama Cloud, atau server Ollama sendiri", placeholder: "API key Ollama Cloud, atau http://…:11434", address: true },
  claude: { name: "Claude Console", desc: "API key Anthropic, ditagih per token", placeholder: "sk-ant-…" },
};

type Open = { id: LoginProviderId; session?: LoginSession };

/** Login provider AI dari HP (setara dialog "login provider" di dashboard). Khusus pemilik. */
export function ProviderLoginSection() {
  const api = useApi();
  const server = useActiveServer();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<Open | null>(null);
  const [notice, setNotice] = useState<{ id: LoginProviderId; text: string; error?: boolean } | null>(null);

  const { data } = useQuery({ queryKey: ["provider-logins", server?.id], queryFn: () => api!.providerLogins(), enabled: !!api });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["provider-logins", server?.id] });
    void queryClient.invalidateQueries({ queryKey: ["models", server?.id] });
  };

  /** sesi OAuth selesai / gagal / masih menunggu */
  const settle = (id: LoginProviderId, session: LoginSession | null) => {
    if (session?.state === "waiting") return;
    setOpen(null);
    if (session?.state === "done") {
      setNotice({ id, text: "Login berhasil." });
      refresh();
    } else setNotice({ id, text: session?.error ?? "Sesi login berakhir. Mulai lagi.", error: true });
  };

  const start = useMutation({
    mutationFn: (id: LoginProviderId) => api!.providerLoginStart(id),
    onSuccess: ({ session }, id) => setOpen({ id, session }),
    onError: (e, id) => setNotice({ id, text: e.message, error: true }),
  });
  const submit = useMutation({
    mutationFn: async (v: { id: LoginProviderId; value: string; sessionId?: string }) =>
      v.sessionId
        ? { session: (await api!.providerLoginFinish(v.id, v.sessionId, v.value)).session }
        : { saved: await api!.providerLoginKey(v.id, v.value) },
    onSuccess: (r, v) => {
      if (r.saved) {
        setOpen(null);
        setNotice({ id: v.id, text: r.saved.warning ?? "Key tersimpan dan langsung dipakai." });
        refresh();
      } else settle(v.id, r.session ?? null);
    },
  });
  const logout = useMutation({
    mutationFn: (id: LoginProviderId) => api!.providerLogout(id),
    onSuccess: refresh,
    onError: (e, id) => setNotice({ id, text: e.message, error: true }),
  });

  // selesai dari perangkat lain / jawaban `finish` terlalu lama → pantau sesinya
  const waiting = open?.session && !submit.isPending ? open : null;
  const poll = useQuery({
    queryKey: ["provider-session", server?.id, waiting?.id, waiting?.session?.id],
    queryFn: () => api!.providerLoginSession(waiting!.id),
    enabled: !!api && !!waiting,
    refetchInterval: 3_000,
    gcTime: 0,
  });
  useEffect(() => {
    if (waiting && poll.data) settle(waiting.id, poll.data.session);
    // hanya bereaksi pada jawaban baru
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poll.data]);

  if (!data) return null; // server versi lama belum punya fitur ini

  const close = () => {
    if (open?.session) void api?.providerLoginCancel(open.id).catch(() => {});
    setOpen(null);
    submit.reset();
  };
  const begin = (id: LoginProviderId, method: "oauth" | "key") => {
    close();
    setNotice(null);
    if (method === "key") setOpen({ id });
    else start.mutate(id);
  };

  return (
    <>
      <SectionLabel>Login Provider AI</SectionLabel>
      {data.providers.map((p) => {
        const info = INFO[p.provider];
        if (!info) return null; // provider baru di server yang belum dikenal aplikasi ini
        const isOpen = open?.id === p.provider;
        const label = info.address ? (p.loggedIn ? "Ganti" : "Hubungkan") : p.method === "key" ? (p.loggedIn ? "Ganti key" : "Isi API key") : p.loggedIn ? "Login ulang" : "Login";
        return (
          <Card key={p.provider}>
            <View style={styles.row}>
              <Text style={styles.title}>{info.name}</Text>
              <StatusDot tone={p.loggedIn ? "accent" : "neutral"} label={p.loggedIn ? "login" : "belum login"} />
            </View>
            <Text style={styles.muted}>
              {info.desc}
              {p.account ? ` · ${p.account}` : ""}
            </Text>
            {p.note ? <Text style={styles.dim}>{p.note}</Text> : null}
            {!p.used ? <Text style={styles.warn}>Belum dipakai: tambahkan "{p.provider}" ke provider.order di config server.</Text> : null}
            {isOpen ? (
              <>
                {open.session?.url ? (
                  <ActionButton label="1. Buka halaman login ↗" compact tone="primary" onPress={() => void Linking.openURL(open.session!.url!)} />
                ) : null}
                {info.paste ? <Text style={styles.muted}>2. {info.paste}</Text> : null}
                <SecretForm
                  label={info.paste ? `Hasil login ${info.name}` : info.address ? `API key atau alamat server ${info.name}` : `API key ${info.name}`}
                  placeholder={info.placeholder}
                  submitLabel={info.paste ? "Selesaikan" : "Simpan"}
                  secret={!info.paste && !info.address}
                  busy={submit.isPending}
                  error={submit.error?.message}
                  onSubmit={(value) => submit.mutate({ id: p.provider, value, sessionId: open.session?.id })}
                  onCancel={close}
                />
                {info.paste ? null : <PlainHttpNote url={server?.url} />}
              </>
            ) : p.editable || p.canLogout ? (
              <View style={styles.actions}>
                {p.editable ? (
                  <ActionButton
                    label={label}
                    compact
                    tone={p.loggedIn ? "neutral" : "primary"}
                    loading={start.isPending && start.variables === p.provider}
                    disabled={start.isPending || submit.isPending}
                    onPress={() => begin(p.provider, p.method)}
                  />
                ) : null}
                {p.canLogout ? (
                  <ConfirmButton
                    label={info.address ? "Putuskan" : p.method === "key" ? "Hapus key" : "Logout"}
                    loading={logout.isPending && logout.variables === p.provider}
                    onConfirm={() => { setNotice(null); logout.mutate(p.provider); }}
                  />
                ) : null}
              </View>
            ) : null}
            {notice?.id === p.provider ? <Text style={notice.error ? styles.error : styles.ok}>{notice.text}</Text> : null}
          </Card>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  title: { color: colors.text, fontSize: 14, fontWeight: "600" },
  muted: { color: colors.textMuted, fontSize: 12, lineHeight: 17 },
  dim: { color: colors.textDim, fontSize: 11, lineHeight: 16 },
  warn: { color: colors.warn, fontSize: 12, lineHeight: 17 },
  error: { color: colors.danger, fontSize: 12, lineHeight: 17 },
  ok: { color: colors.accent, fontSize: 12 },
});
