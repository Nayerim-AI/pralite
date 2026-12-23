import { useQuery } from "@tanstack/react-query";
import { useApi } from "@/hooks/useApi";
import { useActiveServer } from "@/store/servers";

export function useMe() {
  const api = useApi();
  const server = useActiveServer();
  return useQuery({
    queryKey: ["me", server?.id],
    queryFn: () => api!.me(),
    enabled: !!api,
    staleTime: 60_000,
    retry: 1,
  });
}
