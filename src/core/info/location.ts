export type LiveLocation = {
  lat: number;
  lon: number;
  accuracy?: number;
  label: string;
  at: number;
};

export type LocationRequestResult = {
  ok: boolean;
  location: LiveLocation | null;
  /** Short Spanish reason when ok=false */
  error?: string;
};

let cache: LiveLocation | null = null;

/** Reverse-geocode (OpenStreetMap Nominatim → fallback coords label). */
export async function reverseGeocode(
  lat: number,
  lon: number,
): Promise<string> {
  try {
    const url =
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}` +
      `&format=json&accept-language=es`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
    });
    if (res.ok) {
      const json = await res.json();
      const a = json.address || {};
      const name =
        a.city || a.town || a.village || a.municipality || a.suburb || a.county;
      const region = a.state || a.region || a.country;
      if (name && region) return `${name}, ${region}`;
      if (name) return String(name);
      if (json.display_name) {
        return String(json.display_name).split(",").slice(0, 2).join(",").trim();
      }
    }
  } catch {
    // ignore
  }
  return `tu zona (${lat.toFixed(2)}, ${lon.toFixed(2)})`;
}

/**
 * Request browser/WKWebView geolocation (needs Info.plist location keys).
 * Caches for 5 minutes.
 */
export async function getLiveLocation(
  force = false,
): Promise<LiveLocation | null> {
  if (!force && cache && Date.now() - cache.at < 5 * 60_000) {
    return cache;
  }
  if (!navigator.geolocation) return null;

  try {
    const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: force ? 0 : 120_000,
      });
    });
    const lat = pos.coords.latitude;
    const lon = pos.coords.longitude;
    const label = await reverseGeocode(lat, lon);
    cache = {
      lat,
      lon,
      accuracy: pos.coords.accuracy,
      label,
      at: Date.now(),
    };
    return cache;
  } catch {
    return cache; // last known if any
  }
}

/** Force a permission prompt + fresh fix. Used by the Settings button. */
export async function requestLocationAccess(): Promise<LocationRequestResult> {
  if (!navigator.geolocation) {
    return {
      ok: false,
      location: null,
      error: "Este Mac/WebView no tiene GPS disponible.",
    };
  }
  clearLocationCache();
  try {
    const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      });
    });
    const lat = pos.coords.latitude;
    const lon = pos.coords.longitude;
    const label = await reverseGeocode(lat, lon);
    cache = {
      lat,
      lon,
      accuracy: pos.coords.accuracy,
      label,
      at: Date.now(),
    };
    return { ok: true, location: cache };
  } catch (err) {
    const code = Number((err as { code?: number })?.code || 0);
    const error =
      code === 1
        ? "Permiso denegado. En Privacidad → Ubicación, activa MORI AI."
        : code === 2
          ? "No pude obtener la señal GPS. Prueba cerca de una ventana."
          : code === 3
            ? "Tardó demasiado. Vuelve a pulsar Activar ubicación."
            : "No pude leer la ubicación. Revisa Privacidad → Ubicación.";
    return { ok: false, location: cache, error };
  }
}

export function getCachedLocation(): LiveLocation | null {
  return cache;
}

export function clearLocationCache() {
  cache = null;
}

/** Warm location in background (call on boot when useLiveLocation). */
export function warmLocation() {
  void getLiveLocation(false);
}
