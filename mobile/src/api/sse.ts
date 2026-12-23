import EventSource from "react-native-sse";
import { buildAuthHeaders, normalizeBaseUrl } from "./client";
import type { HarnessEvent, ServerProfile } from "./types";

export type SseStatus = "idle" | "connecting" | "live" | "reconnecting" | "error";

export interface SseClientCallbacks {
  onStatus: (status: SseStatus, error?: string) => void;
  onEvent: (event: HarnessEvent) => void;
}

/**
 * Wrapper SSE untuk `/api/events` dengan dukungan header custom (Bearer + CF Access)
 * dan exponential backoff reconnect saat koneksi tunnel / jaringan HP terputus.
 */
export class PraliteSseManager {
  private es: EventSource | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private disposed = false;

  constructor(
    private readonly server: ServerProfile,
    private readonly callbacks: SseClientCallbacks,
  ) {}

  start() {
    this.disposed = false;
    this.connect();
  }

  stop() {
    this.disposed = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.es) {
      this.es.removeAllEventListeners();
      this.es.close();
      this.es = null;
    }
    this.callbacks.onStatus("idle");
  }

  private connect() {
    if (this.disposed) return;
    if (this.es) {
      this.es.removeAllEventListeners();
      this.es.close();
      this.es = null;
    }

    const url = `${normalizeBaseUrl(this.server.url)}/api/events`;
    this.callbacks.onStatus(this.attempt === 0 ? "connecting" : "reconnecting");

    const es = new EventSource(url, {
      headers: buildAuthHeaders(this.server),
      pollingInterval: 0, // reconnect kita kelola sendiri dengan backoff
    });
    this.es = es;

    es.addEventListener("open", () => {
      this.attempt = 0;
      this.callbacks.onStatus("live");
    });

    es.addEventListener("message", (ev) => {
      if (!ev.data) return;
      try {
        const parsed = JSON.parse(ev.data) as HarnessEvent;
        this.callbacks.onEvent(parsed);
      } catch {
        // abaikan payload non-JSON (mis. komentar ping)
      }
    });

    es.addEventListener("error", (ev) => {
      const msg = "message" in ev && typeof ev.message === "string" ? ev.message : "Koneksi SSE terputus";
      es.removeAllEventListeners();
      es.close();
      this.es = null;
      if (this.disposed) return;

      this.attempt += 1;
      const delayMs = Math.min(30_000, 1_500 * Math.pow(2, Math.min(this.attempt - 1, 4)));
      this.callbacks.onStatus("reconnecting", msg);
      this.retryTimer = setTimeout(() => this.connect(), delayMs);
    });
  }
}
