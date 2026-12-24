"use client";

import { useEffect, useState, type ReactNode } from "react";

/** From the server (see collectButton in src/lib/collect/public.ts): null when this site isn't the live shop. */
export type CollectButtonInfo = { opensAt: string; openNow: boolean } | null;

/**
 * True once click & collect is open to customers. Most pages are built ahead of time, some before
 * the opening, so the browser checks the clock again and switches over at the moment itself.
 * Once the server says it's open, a phone with a slow clock can't hide it again.
 */
export function useCollectOpen(info: CollectButtonInfo): boolean {
  const opensAt = info?.opensAt ?? null;
  const openNow = Boolean(info?.openNow);
  const [open, setOpen] = useState(openNow);
  useEffect(() => {
    if (!opensAt) { setOpen(false); return; }
    if (openNow) { setOpen(true); return; }
    const wait = Date.parse(opensAt) - Date.now();
    if (wait <= 0) { setOpen(true); return; }
    if (wait > 2 ** 31 - 1) return; // further off than a timer can wait
    const timer = window.setTimeout(() => setOpen(true), wait + 1000);
    return () => window.clearTimeout(timer);
  }, [opensAt, openNow]);
  return open;
}

/** Shows `open` once customers can order, `soon` until then. Only one of them is ever on the page. */
export function CollectOpenSwitch({ info, open, soon }: { info: CollectButtonInfo; open: ReactNode; soon: ReactNode }) {
  return <>{useCollectOpen(info) ? open : soon}</>;
}
