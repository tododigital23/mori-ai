import { getLiveLocation } from "./location";

export type LiveFact = {
  kind: "weather" | "time" | "date" | "general";
  text: string;
};

export type ReplyLang = "en" | "es";

const WEATHER_RE =
  /(tiempo\s+que\s+(va\s+a\s+)?hacer|tiempo\s+que\s+hace|qu[eé]\s+tiempo|qu[eé]\s+tipo(?=\s+(va|hace|ser|ser[aá]|hoy))|el\s+tiempo|dime\s+el\s+tiempo|tiempo\s+de|clima|temperatura|llueve|llover|hace\s+(fr[ií]o|calor)|weather|forecast|humidity|wind|what.?s\s+the\s+weather|how.?s\s+the\s+weather|va\s+a\s+llover|va\s+a\s+ser\s+hoy|mi\s+zona)/i;

const TIME_RE =
  /(qu[eé]\s+hora|la\s+hora|what\s+time|dime\s+la\s+hora|\bhora\s+es\b|tell\s+me\s+the\s+time)/i;
const DATE_RE =
  /(qu[eé]\s+d[ií]a|la\s+fecha|hoy\s+es|what\s+day|fecha\s+de\s+hoy|qu[eé]\s+d[ií]a\s+es|what.?s\s+the\s+date)/i;
const WHERE_RE =
  /(donde\s+estoy|d[oó]nde\s+estoy|mi\s+ubicaci[oó]n|where\s+am\s+i|en\s+qu[eé]\s+ciudad|my\s+(area|zone|location))/i;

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

/** Extract city from "tiempo de Toledo", "weather in Barcelona" */
export function extractCityFromText(text: string, fallback = ""): string {
  const t = text.trim();

  const patterns = [
    /(?:tiempo|clima|temperatura|weather)\s+(?:de|en|para|in|for)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ][\wÁÉÍÓÚÑáéíóúñ\-]+(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ][\wÁÉÍÓÚÑáéíóúñ\-]+)?)/i,
    /(?:en|de|para|in|for)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ][\wÁÉÍÓÚÑáéíóúñ\-]+)(?:\s*[-–,]\s*(?:España|Spain|México|Mexico|Argentina|Colombia|Chile|Perú|Peru))?/i,
    /\b([A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,})(?:\s*[-–]\s*(?:España|Spain))\b/,
  ];

  for (const re of patterns) {
    const m = t.match(re);
    if (m?.[1]) {
      let city = m[1].replace(/[-–].*$/, "").trim();
      if (
        /^(el|la|los|las|un|una|hoy|ahora|tiempo|clima|que|hace|dime|necesito|the|my|zone|area)$/i.test(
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

function parseCityQuery(city: string): { name: string; countryCode?: string } {
  const raw = city.trim();
  const lower = raw.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  if (/espana|spain|\bes\b/.test(lower)) {
    const name = raw
      .split(/[,/-]/)[0]
      .replace(/\b(españa|espana|spain)\b/gi, "")
      .trim();
    return { name: name || "Guadalajara", countryCode: "ES" };
  }
  if (/mexico|méxico|\bmx\b/.test(lower)) {
    const name = raw.split(/[,/-]/)[0].replace(/\b(m[eé]xico|mexico)\b/gi, "").trim();
    return { name: name || "Guadalajara", countryCode: "MX" };
  }
  return { name: raw || "Madrid" };
}

async function geocodeCity(
  city: string,
): Promise<{ lat: number; lon: number; name: string } | null> {
  const { name, countryCode } = parseCityQuery(city);
  let url =
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}` +
    `&count=5&language=en&format=json`;
  if (countryCode) url += `&countryCode=${countryCode}`;

  const res = await fetch(url);
  if (!res.ok) return null;
  const json = await res.json();
  const results = (json.results || []) as Array<{
    latitude: number;
    longitude: number;
    name: string;
    admin1?: string;
    country?: string;
    country_code?: string;
  }>;
  if (!results.length) return null;

  let hit = results[0];
  if (countryCode) {
    hit =
      results.find(
        (r) => (r.country_code || "").toUpperCase() === countryCode,
      ) || hit;
  }
  return {
    lat: hit.latitude,
    lon: hit.longitude,
    name: [hit.name, hit.admin1, hit.country].filter(Boolean).join(", "),
  };
}

let coordsCache: {
  key: string;
  at: number;
  value: { lat: number; lon: number; name: string };
} | null = null;

async function resolveCoords(
  city: string,
  preferLive = false,
): Promise<{ lat: number; lon: number; name: string }> {
  // Prefer GPS for “my area / mi zona”
  if (preferLive || !city.trim()) {
    const live = await getLiveLocation(true);
    if (live) {
      const value = { lat: live.lat, lon: live.lon, name: live.label };
      coordsCache = { key: `live:${live.label}`, at: Date.now(), value };
      return value;
    }
  }

  const key = city.trim().toLowerCase() || "madrid";
  if (
    coordsCache &&
    coordsCache.key === key &&
    Date.now() - coordsCache.at < 30 * 60_000
  ) {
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

  const fallback = (await geocodeCity(city || "Madrid,Spain")) || {
    lat: 40.4168,
    lon: -3.7038,
    name: "Madrid, Spain",
  };
  coordsCache = { key, at: Date.now(), value: fallback };
  return fallback;
}

const WMO_EN: Record<number, string> = {
  0: "clear",
  1: "mostly clear",
  2: "partly cloudy",
  3: "overcast",
  45: "foggy",
  48: "foggy",
  51: "light drizzle",
  53: "drizzle",
  55: "heavy drizzle",
  61: "light rain",
  63: "rain",
  65: "heavy rain",
  71: "light snow",
  73: "snow",
  75: "heavy snow",
  80: "showers",
  95: "thunderstorms",
};

const WMO_ES: Record<number, string> = {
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
  lang: ReplyLang = "es",
): Promise<string> {
  const place = await resolveCoords(city, preferLive);
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`;

  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(lang === "en" ? "Weather lookup failed" : "No pude consultar el clima");
  }
  const json = await res.json();
  const cur = json.current;
  const daily = json.daily;
  const code = cur.weather_code as number;
  const desc =
    lang === "en" ? WMO_EN[code] || "mixed" : WMO_ES[code] || "variable";
  const temp = Math.round(cur.temperature_2m);
  const max = Math.round(daily.temperature_2m_max[0]);
  const min = Math.round(daily.temperature_2m_min[0]);
  const rain = daily.precipitation_probability_max[0];

  if (lang === "en") {
    return (
      `Right now in ${place.name} it's ${desc}, ${temp} degrees. ` +
      `Today high ${max}, low ${min}. ` +
      `Rain chance ${rain} percent.`
    );
  }
  return (
    `Ahora en ${place.name} está ${desc}, a ${temp} grados. ` +
    `Hoy subirá a ${max} y bajará a ${min}. ` +
    `Probabilidad de lluvia: ${rain} por ciento.`
  );
}

function spokenTime(lang: ReplyLang): string {
  const locale = lang === "en" ? "en-US" : "es-ES";
  const time = new Date().toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
  });
  return lang === "en" ? `It's ${time}.` : `Son las ${time}.`;
}

function spokenDate(lang: ReplyLang): string {
  const locale = lang === "en" ? "en-US" : "es-ES";
  const date = new Date().toLocaleDateString(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return lang === "en" ? `Today is ${date}.` : `Hoy es ${date}.`;
}

export async function answerFastFact(
  userText: string,
  defaultCity: string,
  useLiveLocation = true,
  lang: ReplyLang = "es",
): Promise<string | null> {
  const t = userText.trim();
  if (!t || t.length > 200) return null;

  if (isWhereAsk(t)) {
    const live = await getLiveLocation(true);
    if (!live) {
      return lang === "en"
        ? "I don't have location permission. Enable it in Mac Privacy → Location, and in MORI Settings."
        : "No tengo permiso de ubicación. Actívalo en Ajustes del Mac → Privacidad → Ubicación.";
    }
    return lang === "en"
      ? `You're near ${live.label}.`
      : `Estás cerca de ${live.label}.`;
  }

  if (isWeatherAsk(t)) {
    const spokenCity = extractCityFromText(t, "");
    // “my zone / mi zona” → GPS; else configured city (e.g. Guadalajara, Spain)
    const wantLive =
      useLiveLocation &&
      (!spokenCity || /\b(mi\s+zona|my\s+(area|zone)|here|aqui|aquí)\b/i.test(t));
    const city =
      spokenCity ||
      (wantLive ? "" : defaultCity || "Guadalajara, Spain");
    try {
      return await fetchWeatherSpoken(
        city || defaultCity || "Guadalajara, Spain",
        wantLive || (!spokenCity && useLiveLocation),
        lang,
      );
    } catch (err) {
      return lang === "en"
        ? `I couldn't check the weather. ${(err as Error).message}`
        : `No pude mirar el tiempo ahora mismo. ${(err as Error).message}`;
    }
  }

  if (isTimeAsk(t)) return spokenTime(lang);
  if (isDateAsk(t)) return spokenDate(lang);

  return null;
}

export async function gatherLiveContext(
  userText: string,
  defaultCity: string,
  useLiveLocation = true,
  lang: ReplyLang = "es",
): Promise<string> {
  if (!needsLiveInfo(userText)) return "";
  try {
    const fact = await answerFastFact(
      userText,
      defaultCity,
      useLiveLocation,
      lang,
    );
    return fact || "";
  } catch (err) {
    return `Live data error: ${(err as Error).message}`;
  }
}
