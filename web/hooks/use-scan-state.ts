"use client";

import { useQuery } from "@tanstack/react-query";
import type { ScanProgress } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

export function useIsScanning(): boolean {
  const { data } = useQuery<boolean>({
    queryKey: queryKeys.scanning,
    queryFn: () => false,
    initialData: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return data;
}

export function useScanProgress(): ScanProgress | null {
  const { data } = useQuery<ScanProgress | null>({
    queryKey: queryKeys.scanProgress,
    queryFn: () => null,
    initialData: null,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return data;
}
