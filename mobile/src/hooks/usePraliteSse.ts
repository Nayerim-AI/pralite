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
  const staleKeys = useRef(new Set<string>());
  const invalidateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!server || !canStream) {
      reset();
      return;
    }

    const scheduleRefresh = (...keys: string[]) => {
      for (const k of keys) staleKeys.current.add(k);
      if (invalidateTimer.current) return;
      invalidateTimer.current = setTimeout(() => {
        invalidateTimer.current = null;
        void queryClient.invalidateQueries({ queryKey: ["state", server.id] });
        void queryClient.invalidateQueries({ queryKey: ["overview", server.id] });
        for (const k of staleKeys.current) void queryClient.invalidateQueries({ queryKey: [k, server.id] });
        staleKeys.current.clear();
      }, 600);
    };

    let connectedBefore = false;
    const manager = new PraliteSseManager(server, {
      onStatus: (status, err) => {
        setStatus(status, err);
        if (status === "live") {
          // tersambung lagi (mis. app baru dibuka dari background): event selama terputus terlewat
          if (connectedBefore) scheduleRefresh("channels", "models", "provider-logins", "web-keys");
          else scheduleRefresh();
          connectedBefore = true;
        }
      },
      onEvent: (event) => {
        pushEvent(event);
        // pengaturan diubah dari dashboard / HP lain → layar Sistem ikut
        if (/^provider\.log(in|out)$/.test(event.type)) return scheduleRefresh("provider-logins", "models");
        if (event.type === "web.key") return scheduleRefresh("web-keys");
        if (event.type === "whatsapp.limits" || event.type === "whatsapp.group_mode") return scheduleRefresh("channels");
        if (event.type === "model.changed") return scheduleRefresh("models");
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
