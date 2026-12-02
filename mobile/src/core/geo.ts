import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import type { Loc } from "./types";

/** Best-effort position. Returns null (never throws) so an SOS is never blocked by a missing GPS fix. */
export async function getLocation(): Promise<Loc | null> {
  try {
    if (Capacitor.isNativePlatform()) {
      const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 });
      return { lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) };
    }
    return await new Promise<Loc | null>((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy) }),
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 },
      );
    });
  } catch {
    return null;
  }
}

export async function getBattery(): Promise<number | undefined> {
  try {
    const b = await (navigator as any).getBattery?.();
    return b ? Math.round(b.level * 100) : undefined;
  } catch {
    return undefined;
  }
}
