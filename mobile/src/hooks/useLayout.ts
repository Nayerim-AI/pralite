import { useState } from "react";
import { useWindowDimensions } from "react-native";
import { useActiveServer } from "@/store/servers";

/**
 * Susunan mengikuti lebar jendela, bukan jenis perangkat: aplikasi yang dibuka berdampingan (split-screen)
 * di tablet tetap dapat tampilan HP saat jendelanya sempit. Batasnya mengikuti ukuran jendela Material (dp).
 * - `rail`: menu pindah dari bawah ke kiri, form jadi dialog di tengah.
 * - `split`: daftar dan detail berdampingan, kartu jadi dua kolom.
 */
export function useLayout() {
  const { width } = useWindowDimensions();
  return { rail: width >= 600, split: width >= 840 };
}

/** Yang sedang dibuka di panel kanan; gugur sendiri saat pindah server. */
export function useSelection<T>() {
  const serverId = useActiveServer()?.id;
  const [picked, setPicked] = useState<{ serverId?: string; value: T } | null>(null);
  const value = picked && picked.serverId === serverId ? picked.value : null;
  return [value, (next: T) => setPicked({ serverId, value: next })] as const;
}
