import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { PraliteSseManager } from "@/api/sse";
import { useMe } from "@/hooks/useMe";
import { useActiveServer } from "@/store/servers";
import { useSseStore } from "@/store/sse";

/**
 * Mengelola satu koneksi SSE `/api/events` untuk server aktif (hanya jika user punya izin goals/owner),
 * otomatis pause saat app di background dan melakukan invalidasi cache React Query saat ada event perubahan.
 */
export function usePraliteSse() {
  const server = useActiveServer();
  const { data: me } = useMe();
  const canStream = !!me && (me.role === "owner" || me.scopes.goals);
  const queryClient = useQueryClient();
  const setStatus = useSseStore((s) => s.setStatus);
  const pushEvent = useSseStore((s) => s.pushEvent);
  const reset = useSseStore((s) => s.reset);
  const invalidateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!server || !canStream) {
      reset();
      return;
    }

    const scheduleRefresh = () => {
      if (invalidateTimer.current) return;
      invalidateTimer.current = setTimeout(() => {
        invalidateTimer.current = null;
        void queryClient.invalidateQueries({ queryKey: ["state", server.id] });
        void queryClient.invalidateQueries({ queryKey: ["overview", server.id] });
      }, 600);
    };

    const manager = new PraliteSseManager(server, {
      onStatus: (status, err) => {
        setStatus(status, err);
        if (status === "live") {
          scheduleRefresh();
        }
      },
      onEvent: (event) => {
        pushEvent(event);
        if (
          event.type.startsWith("goal.") ||
          event.type.startsWith("bead.") ||
          event.type.startsWith("run.") ||
          event.type.startsWith("followup.") ||
          event.type.startsWith("model.")
        ) {
          scheduleRefresh();
        }
      },
    });

    if (AppState.currentState === "active") {
      manager.start();
    }

    const sub = AppState.addEventListener("change", (nextState: AppStateStatus) => {
      if (nextState === "active") {
        manager.start();
      } else {
        manager.stop();
      }
    });

    return () => {
      sub.remove();
      manager.stop();
      if (invalidateTimer.current) {
        clearTimeout(invalidateTimer.current);
        invalidateTimer.current = null;
      }
    };
  }, [server, canStream, queryClient, setStatus, pushEvent, reset]);
}
