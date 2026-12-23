import { useEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { ActionButton } from "@/components/ui";
import { colors, radii, spacing } from "@/theme/tokens";

/** Angka jatah per hari. Disimpan saat selesai mengetik; kosong = ikut nilai yang lebih umum (`fallback`), 0 = lihat `hint`. */
export function LimitInput({
  label,
  hint,
  value,
  fallback,
  disabled,
  onSave,
}: {
  label: string;
  hint?: string;
  value: number | null;
  fallback: number;
  disabled?: boolean;
  /** gagal (reject) → isian kembali ke nilai yang berlaku */
  onSave: (value: number | null) => Promise<unknown>;
}) {
  const shown = value == null ? "" : String(value);
  /** null = tidak sedang diubah: tampilkan nilai dari server, jadi ikut berubah kalau diatur dari dashboard */
  const [draft, setDraft] = useState<string | null>(null);

  const commit = async () => {
    if (draft == null) return;
    try {
      if (draft !== shown) await onSave(draft === "" ? null : Number(draft));
    } catch {
      // pesan errornya ditampilkan pemanggil
    } finally {
      setDraft(null);
    }
  };

  return (
    <View style={styles.limitRow}>
      <View style={styles.flex}>
        <Text style={styles.label}>{label}</Text>
        {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      </View>
      <TextInput
        style={[styles.input, styles.limitInput]}
        value={draft ?? shown}
        onChangeText={(t) => setDraft(t.replace(/\D/g, "").slice(0, 5))}
        onBlur={() => void commit()}
        editable={!disabled}
        keyboardType="number-pad"
        returnKeyType="done"
        placeholder={fallback ? String(fallback) : "∞"}
        placeholderTextColor={colors.textDim}
        accessibilityLabel={label}
      />
    </View>
  );
}

/** Satu isian + simpan/batal. `secret` untuk API key; isian tetap ada kalau server menolak. */
export function SecretForm({
  label,
  placeholder,
  submitLabel = "Simpan",
  secret = true,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  label: string;
  placeholder: string;
  submitLabel?: string;
  secret?: boolean;
  busy: boolean;
  error?: string | null;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState("");
  const submit = () => {
    if (value.trim() && !busy) onSubmit(value.trim());
  };
  return (
    <View style={styles.form}>
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={setValue}
        onSubmitEditing={submit}
        editable={!busy}
        placeholder={placeholder}
        placeholderTextColor={colors.textDim}
        secureTextEntry={secret}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        accessibilityLabel={label}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <View style={styles.actions}>
        <ActionButton label={submitLabel} compact tone="primary" loading={busy} disabled={!value.trim()} onPress={submit} />
        <ActionButton label="Batal" compact disabled={busy} onPress={onCancel} />
      </View>
    </View>
  );
}

/** Tombol yang menghapus sesuatu: ketukan pertama minta konfirmasi, kedua menjalankan. */
export function ConfirmButton({ label, loading, onConfirm }: { label: string; loading?: boolean; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <ActionButton
      label={armed ? "Yakin? Ketuk lagi" : label}
      compact
      tone={armed ? "danger" : "neutral"}
      loading={loading}
      onPress={() => {
        if (timer.current) clearTimeout(timer.current);
        if (armed) {
          setArmed(false);
          onConfirm();
          return;
        }
        setArmed(true);
        timer.current = setTimeout(() => setArmed(false), 4_000);
      }}
    />
  );
}

/** Peringatan kalau server dibuka tanpa HTTPS: key terkirim tanpa enkripsi. */
export function PlainHttpNote({ url }: { url?: string }): ReactNode {
  if (!url || !/^http:\/\//i.test(url)) return null;
  return <Text style={styles.hint}>Server ini dibuka lewat HTTP: key terkirim tanpa enkripsi, kecuali lewat VPN/Tailscale.</Text>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  limitRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  label: { color: colors.textMuted, fontSize: 12 },
  hint: { color: colors.textDim, fontSize: 11, lineHeight: 16 },
  input: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    color: colors.text,
    fontSize: 14,
  },
  limitInput: { width: 84, paddingVertical: 6, textAlign: "right" },
  form: { gap: spacing.sm },
  actions: { flexDirection: "row", gap: spacing.sm },
  error: { color: colors.danger, fontSize: 12, lineHeight: 17 },
});
