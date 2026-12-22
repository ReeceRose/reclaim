"use client";

import { useEffect, useRef, useState } from "react";
import { useQueryParams } from "@/hooks/use-query-params";

const DEBOUNCE_MS = 300;

export function useSearchQuery(key = "q", resetKey?: string) {
  const { get, set } = useQueryParams();
  const committed = get(key) ?? "";
  const [input, setInput] = useState(committed);
  const written = useRef(committed);

  useEffect(() => {
    if (committed === written.current) return;
    written.current = committed;
    setInput(committed);
  }, [committed]);

  useEffect(() => {
    const next = input.trim();
    if (next === written.current) return;
    const timer = setTimeout(() => {
      written.current = next;
      set({
        [key]: next || null,
        ...(resetKey ? { [resetKey]: null } : {}),
      });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [input, key, resetKey, set]);

  return { input, setInput, committed };
}
