import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import type { MeshNode } from "../core/node";

export const NodeContext = createContext<MeshNode | null>(null);

/** Re-renders whenever the node's state changes. */
export function useNode(): MeshNode {
  const node = useContext(NodeContext)!;
  useSyncExternalStore((cb) => node.subscribe(cb), () => node.version);
  return node;
}

/** Ticks so "2 min ago" labels stay fresh. */
export function useNow(everyMs = 15000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), everyMs); return () => clearInterval(t); }, [everyMs]);
  return now;
}
