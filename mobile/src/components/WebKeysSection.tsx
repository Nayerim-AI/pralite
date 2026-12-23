import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Linking from "expo-linking";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { WebKeyId } from "@/api/types";
import { ConfirmButton, PlainHttpNote, SecretForm } from "@/components/fields";
import { ActionButton, Card, SectionLabel, StatusDot } from "@/components/ui";
import { useApi } from "@/hooks/useApi";
import { useActiveServer } from "@/store/servers";
import { colors, spacing } from "@/theme/tokens";

const INFO: Record<WebKeyId, { desc: string; url: string; placeholder: string; note: string }> = {
  brave: {
    desc: "Mesin cari utama kalau diisi",
    url: "https://api-dashboard.search.brave.com/app/keys",
    placeholder: "key Brave Search",
    note: "Tiap pencarian memotong kredit Brave kamu. Menguji key = 1 pencarian.",
  },
  jina: {
    desc: "Membaca halaman yang kosong / menolak bot, plus cadangan mesin cari",
    url: "https://jina.ai/api-key/",
    placeholder: "jina_…",
    note: "Tiap pencarian lewat Jina memotong minimal 10.000 token; baca halaman sesuai panjangnya.",
  },
};
const ENGINE: Record<string, string> = { brave: "Brave", jina: "Jina", bing: "Bing", searxng: "SearXNG" };

/** Key Brave Search & Jina Reader (setara kartu "pencarian web" di dashboard). Khusus pemilik. */
export function WebKeysSection() {
  const api = useApi();
  const server = useActiveServer();
  const queryClient = useQueryClient();
  const queryKey = ["web-keys", server?.id];
  const [editing, setEditing] = useState<WebKeyId | null>(null);
  const [warning, setWarning] = useState<{ id: WebKeyId; text: string } | null>(null);

  const { data } = useQuery({ queryKey, queryFn: () => api!.webKeys(), enabled: !!api });

  const mut = useMutation({
    mutationFn: (v: { id: WebKeyId; key?: string }) => (v.key ? api!.webKeySave(v.id, v.key) : api!.webKeyClear(v.id)),
    onSuccess: ({ warning: text, ...report }, v) => {
      queryClient.setQueryData(queryKey, report);
      setEditing(null);
      setWarning(text ? { id: v.id, text } : null);
    },
  });

  if (!data) return null; // server versi lama belum punya fitur ini

  return (
    <>
      <SectionLabel>Pencarian Web</SectionLabel>
      <Text style={styles.dim}>Urutan cari: {data.order.map((x) => ENGINE[x] ?? x).join(" → ")}</Text>
      {!data.enabled ? <Text style={styles.warn}>Akses web sedang dimatikan di config server (tools.web.enabled).</Text> : null}
      {data.keys.map((k) => {
        const busy = mut.isPending && mut.variables?.id === k.id;
        const error = mut.isError && mut.variables?.id === k.id ? mut.error.message : null;
        return (
          <Card key={k.id}>
            <View style={styles.row}>
              <Text style={styles.title}>{k.name}</Text>
              <StatusDot tone={k.configured ? "accent" : "neutral"} label={k.configured ? "key terisi" : "belum diisi"} />
            </View>
            <Text style={styles.muted}>{INFO[k.id].desc}</Text>
            {k.configured && !k.searching ? (
              <Text style={styles.warn}>Tidak dipakai mencari: config server memaksa satu mesin cari (tools.web.search).</Text>
            ) : null}
            {!k.editable ? (
              <Text style={styles.dim}>Key diatur di config server (tools.web.braveKey).</Text>
            ) : editing === k.id ? (
              <>
                <SecretForm
                  label={`API key ${k.name}`}
                  placeholder={INFO[k.id].placeholder}
                  busy={busy}
                  error={error}
                  onSubmit={(key) => mut.mutate({ id: k.id, key })}
                  onCancel={() => { setEditing(null); mut.reset(); }}
                />
                <Text style={styles.dim}>
                  {INFO[k.id].note}{" "}
                  <Text style={styles.link} onPress={() => void Linking.openURL(INFO[k.id].url)}>
                    Ambil key ↗
                  </Text>
                </Text>
                <PlainHttpNote url={server?.url} />
              </>
            ) : (
              <>
                <View style={styles.actions}>
                  <ActionButton
                    label={k.configured ? "Ganti key" : "Isi key"}
                    compact
                    tone={k.configured ? "neutral" : "primary"}
                    disabled={mut.isPending}
                    onPress={() => { mut.reset(); setWarning(null); setEditing(k.id); }}
                  />
                  {k.configured ? <ConfirmButton label="Hapus key" loading={busy} onConfirm={() => mut.mutate({ id: k.id })} /> : null}
                </View>
                {error ? <Text style={styles.error}>{error}</Text> : null}
              </>
            )}
            {warning?.id === k.id ? <Text style={styles.warn}>{warning.text}</Text> : null}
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
  muted: { color: colors.textMuted, fontSize: 12 },
  dim: { color: colors.textDim, fontSize: 11, lineHeight: 16 },
  link: { color: colors.accent, fontWeight: "600" },
  warn: { color: colors.warn, fontSize: 12, lineHeight: 17 },
  error: { color: colors.danger, fontSize: 12, lineHeight: 17 },
});
