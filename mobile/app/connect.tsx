import { CameraView, useCameraPermissions } from "expo-camera";
import { useRouter } from "expo-router";
import { useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { PraliteApiClient } from "@/api/client";
import { ActionButton, Badge, Card, ErrorBanner, SectionLabel } from "@/components/ui";
import { ConfirmSheet } from "@/components/ui/ConfirmSheet";
import { useToast } from "@/components/ui/Toast";
import { parsePairingPayload, useServersStore } from "@/store/servers";
import { useTheme } from "@/theme/ThemeContext";
import { colors, contentWidth, radii, spacing } from "@/theme/tokens";

export default function ConnectScreen() {
  const palette = useTheme();
  const toast = useToast();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const servers = useServersStore((s) => s.servers);
  const activeId = useServersStore((s) => s.activeId);
  const addServer = useServersStore((s) => s.addServer);
  const setActiveServer = useServersStore((s) => s.setActiveServer);
  const removeServer = useServersStore((s) => s.removeServer);
  const [confirmRemove, setConfirmRemove] = useState<{ id: string; name: string } | null>(null);

  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [pairUri, setPairUri] = useState("");
  const [showCf, setShowCf] = useState(false);
  const [cfClientId, setCfClientId] = useState("");
  const [cfClientSecret, setCfClientSecret] = useState("");

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [qrOpen, setQrOpen] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();

  async function openQrScanner() {
    setErrorMsg(null);
    if (!permission?.granted) {
      const res = await requestPermission();
      if (!res.granted) {
        setErrorMsg("Izin kamera dibutuhkan untuk memindai QR code pairing.");
        return;
      }
    }
    setQrOpen(true);
  }

  function handleBarcodeScanned(raw: string) {
    const parsed = parsePairingPayload(raw);
    setQrOpen(false);
    if (!parsed) {
      setErrorMsg("Format QR tidak dikenali. Gunakan QR dari Pralite (pralite://connect atau JSON).");
      return;
    }
    setUrl(parsed.url);
    setToken(parsed.token);
    if (parsed.name) setName(parsed.name);
    if (parsed.cfClientId || parsed.cfClientSecret) {
      setShowCf(true);
      setCfClientId(parsed.cfClientId ?? "");
      setCfClientSecret(parsed.cfClientSecret ?? "");
    }
    setStatusMsg("QR terbaca. Tekan Simpan & Sambungkan untuk memverifikasi.");
    setErrorMsg(null);
  }

  async function testConnection() {
    setErrorMsg(null);
    setStatusMsg(null);
    if (!url.trim()) {
      setErrorMsg("URL server tunnel wajib diisi.");
      return;
    }
    setTesting(true);
    try {
      const client = new PraliteApiClient({ url, token, cfClientId, cfClientSecret });
      const hz = await client.healthz();
      let authText = "Belum dicek (token kosong)";
      if (token.trim()) {
        const me = await client.me();
        authText = `Login sebagai ${me.name} (${me.role})`;
      }
      const asstText = hz.assistant?.alive ? "asisten aktif" : "asisten tidak aktif";
      setStatusMsg(`Terhubung ke Pralite v${hz.version} (${asstText}) · ${authText}`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "Gagal menghubungi server");
    } finally {
      setTesting(false);
    }
  }

  async function handleSave() {
    setErrorMsg(null);
    setStatusMsg(null);
    if (!url.trim()) {
      setErrorMsg("URL server tunnel wajib diisi.");
      return;
    }
    setSaving(true);
    try {
      const client = new PraliteApiClient({ url, token, cfClientId, cfClientSecret });
      const me = await client.me();
      await addServer({
        name: name.trim() || `${me.name} (${me.role})`,
        url: url.trim(),
        token: token.trim(),
        cfClientId: cfClientId.trim() || undefined,
        cfClientSecret: cfClientSecret.trim() || undefined,
      });
      router.replace("/(tabs)");
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "Gagal memverifikasi koneksi server");
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[styles.content, { paddingBottom: Math.max(48, insets.bottom + 24) }]}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.hero}>
        <Text style={styles.brand}>pralite</Text>
        <Text style={styles.subtitle}>
          Hubungkan ke server Pralite via Cloudflare Tunnel (HTTPS) menggunakan Gateway Token.
        </Text>
      </View>

      {servers.length > 0 ? (
        <>
          <SectionLabel>Server Tersimpan</SectionLabel>
          <View style={styles.serverList}>
            {servers.map((srv) => {
              const isActive = srv.id === activeId;
              return (
                <Card key={srv.id} style={isActive ? styles.activeCard : undefined}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={styles.rowGap}>
                        <Text style={styles.cardTitle}>{srv.name}</Text>
                        {isActive ? <Badge label="aktif" tone="accent" /> : null}
                      </View>
                      <Text style={styles.muted} numberOfLines={1}>
                        {srv.url}
                      </Text>
                    </View>
                    <View style={styles.rowGap}>
                      {!isActive ? (
                        <ActionButton
                          label="Pakai"
                          compact
                          tone="primary"
                          onPress={async () => {
                            await setActiveServer(srv.id);
                            router.replace("/(tabs)");
                          }}
                        />
                      ) : null}
                      <ActionButton
                        label="Hapus"
                        compact
                        tone="danger"
                        onPress={() => setConfirmRemove({ id: srv.id, name: srv.name })}
                      />
                    </View>
                  </View>
                </Card>
              );
            })}
          </View>
        </>
      ) : null}

      <SectionLabel
        right={
          <Pressable onPress={openQrScanner}>
            <Text style={styles.link}>Scan QR</Text>
          </Pressable>
        }
      >
        Tambah Server Baru
      </SectionLabel>

      <Card>
        <View style={styles.field}>
          <Text style={styles.fieldLabel}>Tempel URI Pairing (opsional)</Text>
          <View style={styles.rowGap}>
            <TextInput
              style={[styles.input, { flex: 1 }]}
              value={pairUri}
              onChangeText={setPairUri}
              placeholder="pralite://connect?url=...&token=..."
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
              autoCorrect={false}
            />
            <ActionButton
              label="Isi"
              compact
              onPress={() => {
                if (pairUri.trim()) {
                  handleBarcodeScanned(pairUri);
                  setPairUri("");
                }
              }}
            />
          </View>
        </View>
        <Field label="Nama profil (opsional)" value={name} onChangeText={setName} placeholder="mis. VPS Ops" />
        <Field
          label="URL Server Tunnel"
          value={url}
          onChangeText={setUrl}
          placeholder="https://pralite.domainkamu.com"
          autoCapitalize="none"
          keyboardType="url"
        />
        <Field
          label="Gateway Token"
          value={token}
          onChangeText={setToken}
          placeholder="Bearer token dari .pralite/gateway-token"
          autoCapitalize="none"
          secureTextEntry
        />

        <Pressable onPress={() => setShowCf((v) => !v)} style={styles.toggleRow}>
          <Text style={styles.toggleText}>
            {showCf ? "▾" : "▸"} Cloudflare Access Service Token (opsional)
          </Text>
        </Pressable>

        {showCf ? (
          <View style={{ gap: spacing.md }}>
            <Field
              label="CF-Access-Client-Id"
              value={cfClientId}
              onChangeText={setCfClientId}
              placeholder="xxxx.access"
              autoCapitalize="none"
            />
            <Field
              label="CF-Access-Client-Secret"
              value={cfClientSecret}
              onChangeText={setCfClientSecret}
              placeholder="Client secret"
              autoCapitalize="none"
              secureTextEntry
            />
          </View>
        ) : null}

        {statusMsg ? (
          <View style={styles.okBox}>
            <Text style={styles.okText}>{statusMsg}</Text>
          </View>
        ) : null}
        {errorMsg ? <ErrorBanner message={errorMsg} /> : null}

        <View style={styles.actions}>
          <ActionButton label="Tes Koneksi" onPress={testConnection} loading={testing} />
          <ActionButton label="Simpan & Sambungkan" tone="primary" onPress={handleSave} loading={saving} />
        </View>
      </Card>

      <Modal visible={qrOpen} animationType="slide" onRequestClose={() => setQrOpen(false)}>
        <View style={styles.qrModal}>
          <CameraView
            style={StyleSheet.absoluteFill}
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={(ev) => {
              if (ev.data) handleBarcodeScanned(ev.data);
            }}
          />
          <View style={[styles.qrOverlay, { paddingBottom: Math.max(40, insets.bottom + 20) }]}>
            <Text style={styles.qrHint}>Arahkan kamera ke QR pairing Pralite</Text>
            <ActionButton label="Tutup" onPress={() => setQrOpen(false)} />
          </View>
        </View>
      </Modal>

      <ConfirmSheet
        visible={!!confirmRemove}
        title="Hapus Server?"
        message={`Profil server "${confirmRemove?.name ?? ""}" beserta token tersimpannya akan dihapus dari perangkat ini.`}
        confirmLabel="Hapus Server"
        onClose={() => setConfirmRemove(null)}
        onConfirm={() => {
          const target = confirmRemove;
          setConfirmRemove(null);
          if (target) {
            void removeServer(target.id);
            toast.show({ message: `Server "${target.name}" dihapus`, tone: "warn" });
          }
        }}
      />
    </ScrollView>
  );
}

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  autoCapitalize,
  keyboardType,
  secureTextEntry,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  autoCapitalize?: "none" | "sentences";
  keyboardType?: "default" | "url";
  secureTextEntry?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textDim}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        keyboardType={keyboardType}
        secureTextEntry={secureTextEntry}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    ...contentWidth.reading,
    padding: spacing.lg,
    paddingBottom: 48,
  },
  hero: {
    gap: spacing.xs,
    marginBottom: spacing.sm,
  },
  brand: {
    color: colors.accent,
    fontSize: 24,
    fontWeight: "800",
    letterSpacing: -0.5,
  },
  subtitle: {
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 19,
  },
  serverList: {
    gap: spacing.sm,
  },
  activeCard: {
    borderColor: colors.accent,
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.sm,
  },
  rowGap: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  cardTitle: {
    color: colors.text,
    fontSize: 15,
    fontWeight: "600",
  },
  muted: {
    color: colors.textMuted,
    fontSize: 12,
  },
  link: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: "600",
  },
  field: {
    gap: 6,
  },
  fieldLabel: {
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: "600",
  },
  input: {
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    color: colors.text,
    fontSize: 14,
  },
  toggleRow: {
    paddingVertical: spacing.xs,
  },
  toggleText: {
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: "500",
  },
  okBox: {
    backgroundColor: colors.accentDim,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: radii.md,
    padding: spacing.md,
  },
  okText: {
    color: colors.accent,
    fontSize: 13,
  },
  actions: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  qrModal: {
    flex: 1,
    backgroundColor: "#000",
    justifyContent: "flex-end",
  },
  qrOverlay: {
    padding: spacing.xl,
    paddingBottom: 40,
    backgroundColor: "rgba(14,15,15,0.85)",
    gap: spacing.md,
    alignItems: "center",
  },
  qrHint: {
    color: colors.text,
    fontSize: 14,
    fontWeight: "600",
  },
});
