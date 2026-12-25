import { Pressable, StyleSheet, Text, View } from "react-native";
import { fmtWhen } from "@/components/format";
import { useTheme } from "@/theme/ThemeContext";
import { radii, spacing } from "@/theme/tokens";

const QUICK_PRESETS = [
  { label: "+15 mnt", getMs: () => Date.now() + 15 * 60_000 },
  { label: "+1 jam", getMs: () => Date.now() + 60 * 60_000 },
  { label: "+3 jam", getMs: () => Date.now() + 3 * 60 * 60_000 },
  {
    label: "Besok 09:00",
    getMs: () => {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
      return d.getTime();
    },
  },
];

export const REPEAT_PRESETS = [
  { label: "Sekali", value: "" },
  { label: "Tiap hari", value: "FREQ=DAILY" },
  { label: "Hari kerja", value: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" },
  { label: "Tiap minggu", value: "FREQ=WEEKLY" },
  { label: "Tiap bulan", value: "FREQ=MONTHLY" },
];

/**
 * Pemilih jadwal & pengulangan Reminder pure-RN (tanpa native date picker):
 * mendukung preset cepat maupun geser hari, jam, dan menit secara presisi.
 */
export function ReminderSchedulePicker({
  dueMs,
  onChangeDueMs,
  repeat,
  onChangeRepeat,
}: {
  dueMs: number;
  onChangeDueMs: (ms: number) => void;
  repeat: string;
  onChangeRepeat: (rrule: string) => void;
}) {
  const palette = useTheme();
  const d = new Date(dueMs);

  const shift = (opts: { days?: number; hours?: number; minutes?: number }) => {
    const next = new Date(dueMs);
    if (opts.days) next.setDate(next.getDate() + opts.days);
    if (opts.hours) next.setHours(next.getHours() + opts.hours);
    if (opts.minutes) next.setMinutes(next.getMinutes() + opts.minutes);
    onChangeDueMs(next.getTime());
  };

  const dayStr = d.toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short" });
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: palette.accent }]}>Jadwal: {fmtWhen(dueMs)}</Text>

      <View style={styles.presetRow}>
        {QUICK_PRESETS.map((p) => (
          <Pressable
            key={p.label}
            onPress={() => onChangeDueMs(p.getMs())}
            style={[styles.chip, { backgroundColor: palette.bg, borderColor: palette.border }]}
          >
            <Text style={[styles.chipText, { color: palette.textMuted }]}>{p.label}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.stepperGrid}>
        <StepperBox
          title="Tanggal"
          value={dayStr}
          onDec={() => shift({ days: -1 })}
          onInc={() => shift({ days: 1 })}
        />
        <StepperBox
          title="Jam"
          value={hh}
          onDec={() => shift({ hours: -1 })}
          onInc={() => shift({ hours: 1 })}
        />
        <StepperBox
          title="Menit"
          value={mm}
          onDec={() => shift({ minutes: -5 })}
          onInc={() => shift({ minutes: 5 })}
        />
      </View>

      <Text style={[styles.subLabel, { color: palette.textDim }]}>Pengulangan</Text>
      <View style={styles.presetRow}>
        {REPEAT_PRESETS.map((rp) => {
          const active = repeat === rp.value;
          return (
            <Pressable
              key={rp.label}
              onPress={() => onChangeRepeat(rp.value)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? palette.accentDim : palette.bg,
                  borderColor: active ? palette.accent : palette.border,
                },
              ]}
            >
              <Text style={[styles.chipText, { color: active ? palette.accent : palette.textMuted }]}>
                {rp.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function StepperBox({
  title,
  value,
  onDec,
  onInc,
}: {
  title: string;
  value: string;
  onDec: () => void;
  onInc: () => void;
}) {
  const palette = useTheme();
  return (
    <View style={[styles.stepper, { backgroundColor: palette.bg, borderColor: palette.border }]}>
      <Text style={[styles.stepTitle, { color: palette.textDim }]}>{title}</Text>
      <View style={styles.stepControls}>
        <Pressable onPress={onDec} style={[styles.stepBtn, { backgroundColor: palette.surfaceElevated }]}>
          <Text style={[styles.stepBtnText, { color: palette.text }]}>−</Text>
        </Pressable>
        <Text style={[styles.stepVal, { color: palette.text }]} numberOfLines={1}>
          {value}
        </Text>
        <Pressable onPress={onInc} style={[styles.stepBtn, { backgroundColor: palette.surfaceElevated }]}>
          <Text style={[styles.stepBtnText, { color: palette.text }]}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  label: { fontSize: 12, fontWeight: "700" },
  subLabel: { fontSize: 11, fontWeight: "600" },
  presetRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radii.full,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontWeight: "600" },
  stepperGrid: { flexDirection: "row", gap: spacing.xs },
  stepper: {
    flex: 1,
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing.xs + 2,
    gap: 4,
    alignItems: "center",
  },
  stepTitle: { fontSize: 10, fontWeight: "600" },
  stepControls: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", width: "100%", gap: 4 },
  stepBtn: {
    width: 26,
    height: 26,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  stepBtnText: { fontSize: 15, fontWeight: "700" },
  stepVal: { fontSize: 12, fontWeight: "700", flex: 1, textAlign: "center" },
});
