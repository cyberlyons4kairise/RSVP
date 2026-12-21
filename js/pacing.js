export function clampWpm(n) {
  const v = Number(n) || 300;
  return Math.min(1000, Math.max(100, Math.round(v / 25) * 25));
}

export function effectiveWpm(targetWpm, ramp, rampWords) {
  const target = clampWpm(targetWpm);
  if (!ramp) return target;
  const start = Math.max(100, Math.round(target * 0.65));
  const t = Math.min(1, Math.max(0, rampWords) / 48);
  return Math.round(start + (target - start) * t);
}

export function delayMs(token, wpm) {
  const speed = Math.max(100, wpm);
  let ms = 60000 / speed;
  const text = token?.text || "";
  const letters = text.replace(/[^0-9A-Za-z\u00C0-\u024F]/g, "");
  if (letters.length >= 8) ms *= 1.35;
  if (/[,;:]$/.test(text)) ms *= 1.45;
  if (token?.sentenceEnd) ms *= 1.9;
  if (token?.paragraphEnd) ms *= 2.25;
  if (token?.chapterEnd) ms *= 2.5;
  return Math.max(40, ms);
}

export function remainingMs(tokens, index, wpm) {
  let total = 0;
  for (let i = index; i < tokens.length; i++) total += delayMs(tokens[i], wpm);
  return total;
}

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}
