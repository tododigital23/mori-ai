import { getLiveLocation } from "./location";

export type LiveFact = {
  kind: "weather" | "time" | "date" | "general";
  text: string;
};

const WEATHER_RE =
  /(tiempo\s+que\s+hace|qu[eé]\s+tiempo|el\s+tiempo|tiempo\s+de|clima|temperatura|llueve|llover|hace\s+(fr[ií]o|calor)|weather|forecast|humedad|viento|hace\s+buen\s+d[ií]a|va\s+a\s+llover)/i;

const TIME_RE = /(qu[eé]\s+hora|la\s+hora|what\s+time|\bhora\b)/i;
const DATE_RE = /(qu[eé]\s+d[ií]a|la\s+fecha|hoy\s+es|what\s+day|fecha\s+de\s+hoy)/i;
const WHERE_RE =
  /(donde\s+estoy|d[oó]nde\s+estoy|mi\s+ubicaci[oó]n|where\s+am\s+i|en\s+qu[eé]\s+ciudad)/i;

export function needsLiveInfo(text: string): boolean {
  return (
    WEATHER_RE.test(text) ||
    TIME_RE.test(text) ||
    DATE_RE.test(text) ||
    WHERE_RE.test(text)
  );
}

export function isWhereAsk(text: string): boolean {
  return WHERE_RE.test(text);
}

export function isWeatherAsk(text: string): boolean {
  return WEATHER_RE.test(text);
}

export function isTimeAsk(text: string): boolean {
  return TIME_RE.test(text) && !WEATHER_RE.test(text);
}

export function isDateAsk(text: string): boolean {
  return DATE_RE.test(text);
}

/** Extract city from "tiempo de Toledo", "en Barcelona", "Toledo-España" */
export function extractCityFromText(text: string, fallback = ""): string {
  const t = text.trim();

  const patterns = [
    /(?:tiempo|clima|temperatura|weather)\s+(?:de|en|para)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ][\wÁÉÍÓÚÑáéíóúñ\-]+(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ][\wÁÉÍÓÚÑáéíóúñ\-]+)?)/i,
    /(?:en|de|para)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ][\wÁÉÍÓÚÑáéíóúñ\-]+)(?:\s*[-–,]\s*(?:España|Spain|México|Mexico|Argentina|Colombia|Chile|Perú|Peru))?/i,
    /\b([A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,})(?:\s*[-–]\s*(?:España|Spain))\b/,
  ];

  for (const re of patterns) {
    const m = t.match(re);
    if (m?.[1]) {
      let city = m[1].replace(/[-–].*$/, "").trim();
      // Ignore common words mistaken as cities
      if (
        /^(el|la|los|las|un|una|hoy|ahora|tiempo|clima|que|hace|dime|necesito)$/i.test(
          city,
        )
      ) {
        continue;
      }
      return city;
    }
  }
  return fallback;
}

async function geocodeCity(city: string): Promise<{ lat: number; lon: number; name: string } | null> {
  const q = city.trim() || "Madrid";
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=es&format=json`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const json = await res.json();
  const hit = json.results?.[0];
  if (!hit) return null;
  return {
    lat: hit.latitude,
    lon: hit.longitude,
    name: [hit.name, hit.admin1, hit.country].filter(Boolean).join(", "),
  };
}

let coordsCache: { key: string; at: number; value: { lat: number; lon: number; name: string } } | null =
  null;

async function resolveCoords(
  city: string,
  preferLive = false,
): Promise<{ lat: number; lon: number; name: string }> {
  // Prefer GPS when walking / no explicit city
  if (preferLive || !city.trim()) {
    const live = await getLiveLocation(false);
    if (live) {
      const value = { lat: live.lat, lon: live.lon, name: live.label };
      coordsCache = { key: `live:${live.label}`, at: Date.now(), value };
      return value;
    }
  }

  const key = city.trim().toLowerCase() || "madrid";
  if (coordsCache && coordsCache.key === key && Date.now() - coordsCache.at < 30 * 60_000) {
    return coordsCache.value;
  }

  if (city.trim()) {
    const geo = await geocodeCity(city);
    if (geo) {
      coordsCache = { key, at: Date.now(), value: geo };
      return geo;
    }
  }

  const live = await getLiveLocation(false);
  if (live) {
    const value = { lat: live.lat, lon: live.lon, name: live.label };
    coordsCache = { key: `live:${live.label}`, at: Date.now(), value };
    return value;
  }

  const fallback = (await geocodeCity(city || "Madrid")) || {
    lat: 40.4168,
    lon: -3.7038,
    name: "Madrid",
  };
  coordsCache = { key, at: Date.now(), value: fallback };
  return fallback;
}

const WMO: Record<number, string> = {
  0: "despejado",
  1: "casi despejado",
  2: "parcialmente nublado",
  3: "nublado",
  45: "con niebla",
  48: "con niebla",
  51: "con llovizna ligera",
  53: "con llovizna",
  55: "con llovizna intensa",
  61: "con lluvia ligera",
  63: "con lluvia",
  65: "con lluvia fuerte",
  71: "con nieve ligera",
  73: "con nieve",
  75: "con nieve intensa",
  80: "con chubascos",
  95: "con tormenta",
};

async function fetchWeatherSpoken(
  city: string,
  preferLive = false,
): Promise<string> {
  const place = await resolveCoords(city, preferLive);
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`;

  const res = await fetch(url);
  if (!res.ok) throw new Error("No pude consultar el clima");
  const json = await res.json();
  const cur = json.current;
  const daily = json.daily;
  const desc = WMO[cur.weather_code as number] || "variable";
  const temp = Math.round(cur.temperature_2m);
  const max = Math.round(daily.temperature_2m_max[0]);
  const min = Math.round(daily.temperature_2m_min[0]);
  const rain = daily.precipitation_probability_max[0];

  return (
    `Ahora en ${place.name} está ${desc}, a ${temp} grados. ` +
    `Hoy subirá a ${max} y bajará a ${min}. ` +
    `Probabilidad de lluvia: ${rain} por ciento.`
  );
}

function spokenTime(): string {
  const time = new Date().toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `Son las ${time}.`;
}

function spokenDate(): string {
  const date = new Date().toLocaleDateString("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return `Hoy es ${date}.`;
}

export async function answerFastFact(
  userText: string,
  defaultCity: string,
  useLiveLocation = true,
): Promise<string | null> {
  const t = userText.trim();
  if (!t || t.length > 200) return null;

  if (isWhereAsk(t)) {
    const live = await getLiveLocation(true);
    if (!live) {
      return "No tengo permiso de ubicación. Actívalo en Ajustes del Mac → Privacidad → Ubicación, y en Ajustes de MORI.";
    }
    return `Estás cerca de ${live.label}.`;
  }

  if (isWeatherAsk(t)) {
    const spokenCity = extractCityFromText(t, "");
    const city = spokenCity || (useLiveLocation ? "" : defaultCity || "Madrid");
    try {
      return await fetchWeatherSpoken(city, useLiveLocation && !spokenCity);
    } catch (err) {
      return `No pude mirar el tiempo ahora mismo. ${(err as Error).message}`;
    }
  }

  if (isTimeAsk(t)) return spokenTime();
  if (isDateAsk(t)) return spokenDate();

  return null;
}

export async function gatherLiveContext(
  userText: string,
  defaultCity: string,
  useLiveLocation = true,
): Promise<string> {
  if (!needsLiveInfo(userText)) return "";
  try {
    if (isWhereAsk(userText)) {
      const live = await getLiveLocation(true);
      return live
        ? `Ubicación actual: ${live.label} (${live.lat.toFixed(3)}, ${live.lon.toFixed(3)})`
        : "Ubicación no disponible (permiso denegado).";
    }
    if (isWeatherAsk(userText)) {
      const spokenCity = extractCityFromText(userText, "");
      const city = spokenCity || (useLiveLocation ? "" : defaultCity || "Madrid");
      return await fetchWeatherSpoken(city, useLiveLocation && !spokenCity);
    }
    if (isTimeAsk(userText)) return spokenTime();
    if (isDateAsk(userText)) return spokenDate();
  } catch (err) {
    return `Error datos en vivo: ${(err as Error).message}`;
  }
  return "";
}
