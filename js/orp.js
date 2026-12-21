/** Spritz Optimal Recognition Point for a display token. */
export function letterCount(token) {
  const letters = String(token).replace(/[^0-9A-Za-z\u00C0-\u024F]/g, "");
  return letters.length || String(token).length || 1;
}

export function orpIndex(token) {
  const text = String(token);
  const n = letterCount(text);
  let idx;
  if (n <= 1) idx = 0;
  else if (n <= 5) idx = 1;
  else if (n <= 9) idx = 2;
  else if (n <= 13) idx = 3;
  else idx = 4;

  // Map letter-based index onto the raw token, skipping leading punctuation.
  let seen = 0;
  let lastLetter = 0;
  for (let i = 0; i < text.length; i++) {
    if (/[0-9A-Za-z\u00C0-\u024F]/.test(text[i])) {
      if (seen === idx) return i;
      lastLetter = i;
      seen++;
    }
  }
  return Math.min(lastLetter, Math.max(0, text.length - 1));
}

export function splitOrp(token) {
  const text = String(token);
  if (!text) return { left: "", orp: "", right: "" };
  const i = Math.max(0, Math.min(orpIndex(text), text.length - 1));
  return {
    left: text.slice(0, i),
    orp: text.slice(i, i + 1),
    right: text.slice(i + 1),
  };
}
