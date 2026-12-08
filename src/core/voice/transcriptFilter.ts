/** Common Whisper hallucinations on silence / noise / short clips / echo */
const GARBAGE = [
  /^(gracias|thank you|thanks|thanks for watching)\.?$/i,
  /^(amen|amén|subtitles?|subt[ií]tulos?)\.?$/i,
  /^(music|m[uú]sica|\(music\)|\[music\])\.?$/i,
  /^(applause|aplausos)\.?$/i,
  /^(you|the|a|el|la|un|una|um+|uh+|eh+|ah+|mm+|hmm+|oh+|ay+)\.?$/i,
  /^[\s.·•…♪♫\-–—¿?¡!]+$/,
  /^(null|undefined|none)\.?$/i,
  /suscri[bp]/i,
  /www\.|http|\.com\b/i,
  /^[\d\s:]+$/,
  /^(hola hola|test test|prueba prueba)\.?$/i,
  /^(.{1,12})\1+$/i,
  // Phantom chat / assistant-sounding hallucinations
  /^(hola|hey|buenas|buenos d[ií]as|buenas tardes|buenas noches)\.?$/i,
  /^hola[,.]?\s+[a-z]{2,20}!?$/i,
  /^(qu[eé]\s+necesitas|en qu[eé]\s+puedo\s+ayudarte|dime|te\s+escucho|aqu[ií]\s+estoy)\.?$/i,
  /^(qu[eé]\s+dices|qu[eé]\s+te\s+pas[oó]|qu[eé]\s+pasa|como\s+estas|c[oó]mo\s+est[aá]s)\.?$/i,
  /^(vale|ok|okay|s[ií]|no|ya|bien|perfecto|claro)\.?$/i,
  /^(noe|mori|luna|herby)[.!]?$/i,
];

/**
 * Drop Whisper garbage / ambient hallucinations.
 * Returns null if the clip should be ignored entirely.
 */
export function cleanTranscript(raw: string): string | null {
  let t = raw
    .replace(/\s+/g, " ")
    .replace(/^["'«»]+|["'«»]+$/g, "")
    .trim();

  if (t.length < 3) return null;
  if (t.length > 280) t = t.slice(0, 280);

  const letters = (t.match(/\p{L}/gu) || []).length;
  if (letters < 3) return null;

  for (const re of GARBAGE) {
    if (re.test(t)) return null;
  }

  const words = t
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return null;
  if (words.length >= 3 && new Set(words).size === 1) return null;

  // Single very short token that's not a known command verb
  if (words.length === 1 && words[0].length < 5) return null;

  t = t
    .replace(/\s*(gracias|thank you|thanks for watching)\.?\s*$/i, "")
    .trim();
  if (t.length < 3) return null;

  return t;
}

/**
 * True only if the utterance looks like an intentional user order/question.
 * Used to avoid starting chats from ambient noise STT.
 */
export function looksLikeIntentionalSpeech(text: string): boolean {
  const t = text.trim();
  if (t.length < 3) return false;
  const lower = t
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
  const words = lower.split(/\s+/).filter(Boolean);
  if (
    words.length < 2 &&
    !/^(hola|hey|activa|despierta|desactiva|duerme|noe|mori)$/.test(lower)
  ) {
    return false;
  }
  // Clear command / question / greeting shape
  if (
    /\b(abre|abrir|habre|hable|apre|cierra|cerrar|escribe|anota|apunta|actualiza|ordena|enfoca|temporizador|busca|mueve|pegar|copia|lee|dime|pon|quita|activa|desactiva|recordatorio|tarea|brew|hola|buenas|telegram|telefonos?)\b/.test(
      lower,
    )
  ) {
    return true;
  }
  if (/\?/.test(t)) return true;
  if (words.length >= 3) return true;
  return false;
}
