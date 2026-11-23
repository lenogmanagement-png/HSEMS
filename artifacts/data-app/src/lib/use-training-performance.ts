import { useQuery } from "@tanstack/react-query";
import type { TrainingPerformance } from "@workspace/db/hse-training-performance";

// Training is a current-year management view, independent of global HSE filters.
// Both dashboard views share the same cache, polling and Training invalidations.
export function useTrainingPerformance() {
  const year = new Date().getUTCFullYear();
  const query = useQuery<TrainingPerformance>({
    queryKey: ["hse-training", "dashboard-summary", { year }],
    queryFn: async () => {
      const response = await fetch(
        `/api/hse/training/dashboard-summary?year=${year}`,
        {
          credentials: "include",
          cache: "no-store",
        },
      );
      const body = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(
          response.status === 403
            ? "You do not have access to HSE Training statistics."
            : body?.error || "Training statistics are temporarily unavailable.",
        );
      return body;
    },
    retry: 1,
    refetchInterval: 10000,
    refetchOnWindowFocus: true,
  });
  return { year, query };
}
