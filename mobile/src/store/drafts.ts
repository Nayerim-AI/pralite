import { create } from "zustand";
import { useActiveServer } from "@/store/servers";

/**
 * Teks yang sedang diketik, per percakapan / goal. Disimpan di luar layar supaya tidak hilang saat tablet
 * diputar (panel kanan dibongkar) atau saat pindah percakapan di panel kiri. Hanya di memori.
 */
const useDraftStore = create<{ drafts: Record<string, string> }>(() => ({ drafts: {} }));

export function useDraft(id: string) {
  const serverId = useActiveServer()?.id;
  const key = `${serverId}/${id}`;
  const draft = useDraftStore((s) => s.drafts[key] ?? "");
  const setDraft = (text: string) => useDraftStore.setState((s) => ({ drafts: { ...s.drafts, [key]: text } }));
  /** obrolan baru sudah punya sesi: teks yang keburu diketik ikut pindah ke sana */
  const moveDraft = (toId: string) =>
    useDraftStore.setState((s) => ({
      drafts: { ...s.drafts, [key]: "", [`${serverId}/${toId}`]: s.drafts[key] ?? "" },
    }));
  return [draft, setDraft, moveDraft] as const;
}
