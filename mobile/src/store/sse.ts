import { create } from "zustand";
import type { SseStatus } from "@/api/sse";
import type { HarnessEvent } from "@/api/types";

interface SseStoreState {
  status: SseStatus;
  lastError: string | null;
  recentEvents: HarnessEvent[];
  setStatus: (status: SseStatus, error?: string) => void;
  pushEvent: (event: HarnessEvent) => void;
  reset: () => void;
}

export const useSseStore = create<SseStoreState>((set) => ({
  status: "idle",
  lastError: null,
  recentEvents: [],
  setStatus: (status, error) => set({ status, lastError: error ?? null }),
  pushEvent: (event) =>
    set((s) => ({
      recentEvents: [event, ...s.recentEvents].slice(0, 60),
    })),
  reset: () => set({ status: "idle", lastError: null, recentEvents: [] }),
}));
