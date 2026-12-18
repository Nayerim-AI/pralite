import { useMemo } from "react";
import { PraliteApiClient } from "@/api/client";
import { useActiveServer } from "@/store/servers";

export function useApi(): PraliteApiClient | null {
  const server = useActiveServer();
  return useMemo(() => (server ? new PraliteApiClient(server) : null), [server]);
}
