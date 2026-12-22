"use client";

import { useEffect, useRef } from "react";
import { QUEUE_PAGE_SIZE } from "@/app/(app)/queue/queue";
import { lastPage } from "@/lib/queue";

export function useClampPage(
  page: number,
  total: number | undefined,
  setPage: (page: number) => void,
) {
  const setPageRef = useRef(setPage);
  useEffect(() => {
    setPageRef.current = setPage;
  });
  useEffect(() => {
    if (total == null) return;
    const last = lastPage(total, QUEUE_PAGE_SIZE);
    if (page > last) setPageRef.current(last);
  }, [page, total]);
}
