/** Common Whisper hallucinations on silence / noise / short clips */
const GARBAGE = [
  /^(gracias|thank you|thanks|thanks for watching)\.?$/i,
  /^(amen|amén|subtitles?|subt[ií]tulos?)\.?$/i,
  /^(music|m[uú]sica|\(music\)|\[music\])\.?$/i,
  /^(applause|aplausos)\.?$/i,
  // Keep short commands (ok/vale/sí/activa) — only drop filler sounds
  /^(you|the|a|el|la|un|una|um+|uh+|eh+|ah+|mm+|hmm+)\.?$/i,
  /^[\s.·•…♪♫\-–—]+$/,
  /^(null|undefined|none)\.?$/i,
  /suscri[bp]/i,
  /www\.|http|\.com\b/i,
  /^[\d\s:]+$/,
  /^(hola hola|test test|prueba prueba)\.?$/i,
  /^(.{1,12})\1+$/i, // repeated short chunk
];

/** Keep only plausible spoken Spanish/English commands or questions. */
export function cleanTranscript(raw: string): string | null {
  let t = raw
    .replace(/\s+/g, " ")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .trim();

  if (t.length < 2) return null;
  if (t.length > 280) t = t.slice(0, 280);

  const letters = (t.match(/\p{L}/gu) || []).length;
  if (letters < 2) return null;

  for (const re of GARBAGE) {
    if (re.test(t)) return null;
  }

  const words = t.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length >= 3 && new Set(words).size === 1) return null;

  // Whisper often pads with “Gracias.” at the end of silence
  t = t.replace(/\s*(gracias|thank you|thanks for watching)\.?\s*$/i, "").trim();
  if (t.length < 2) return null;

  return t;
}
