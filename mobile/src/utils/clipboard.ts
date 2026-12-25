import { Platform, Share } from "react-native";

/**
 * Salin teks ke clipboard (web) atau buka dialog Bagikan/Salin bawaan OS (Android/iOS)
 * tanpa menambah modul native baru sehingga 100% kompatibel dengan OTA update.
 */
export async function copyOrShareText(text: string, title?: string): Promise<"copied" | "shared" | "failed"> {
  if (Platform.OS === "web" && typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return "copied";
    } catch {
      // fallback ke Share
    }
  }
  try {
    await Share.share({ message: text, title });
    return "shared";
  } catch {
    return "failed";
  }
}
