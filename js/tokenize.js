const SENTENCE_END = /[.!?]["')\]]*$/;

export function normalizeText(text) {
  return String(text || "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u00a0/g, " ");
}

export function stripMarkdown(md) {
  let text = normalizeText(md);
  text = text.replace(/^```[\s\S]*?```/gm, "");
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/!\[[^\]]*]\([^)]*\)/g, "");
  text = text.replace(/\[([^\]]+)]\([^)]*\)/g, "$1");
  text = text.replace(/^#{1,6}\s+/gm, "");
  text = text.replace(/^\s{0,3}>\s?/gm, "");
  text = text.replace(/^\s*[-*+]\s+/gm, "");
  text = text.replace(/^\s*\d+\.\s+/gm, "");
  text = text.replace(/(\*\*|__)(.*?)\1/g, "$2");
  text = text.replace(/(\*|_)(.*?)\1/g, "$2");
  text = text.replace(/~~(.*?)~~/g, "$1");
  text = text.replace(/^---+$/gm, "");
  return text;
}

export function chaptersFromPlain(text, fallbackTitle) {
  const raw = normalizeText(text).trim();
  if (!raw) return [];
  const blocks = raw.split(/\n{2,}/);
  return [{ title: fallbackTitle || "Text", paragraphs: blocks.map(cleanPara).filter(Boolean) }];
}

export function chaptersFromMarkdown(md, fallbackTitle) {
  const raw = normalizeText(md);
  const lines = raw.split("\n");
  const chapters = [];
  let current = { title: fallbackTitle || "Markdown", paragraphs: [] };
  let buf = [];

  const flushPara = () => {
    const para = cleanPara(stripMarkdown(buf.join(" ")));
    if (para) current.paragraphs.push(para);
    buf = [];
  };

  const pushChapter = () => {
    flushPara();
    if (current.paragraphs.length) chapters.push(current);
  };

  for (const line of lines) {
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      pushChapter();
      current = { title: cleanPara(stripMarkdown(heading[2])) || "Chapter", paragraphs: [] };
      continue;
    }
    if (!line.trim()) {
      flushPara();
      continue;
    }
    buf.push(line.trim());
  }
  pushChapter();
  if (!chapters.length) return chaptersFromPlain(stripMarkdown(raw), fallbackTitle);
  return chapters;
}

export function chaptersFromExtracted(title, text) {
  const paragraphs = normalizeText(text)
    .split(/\n{2,}/)
    .map(cleanPara)
    .filter(Boolean);
  return { title: title || "Chapter", paragraphs };
}

function cleanPara(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

export function tokenizeChapters(chapters) {
  const tokens = [];
  chapters.forEach((chapter, chapterIndex) => {
    const paragraphs = chapter.paragraphs || [];
    paragraphs.forEach((para, pIndex) => {
      const words = para.split(/\s+/).filter(Boolean);
      words.forEach((word, wIndex) => {
        const lastInPara = wIndex === words.length - 1;
        const lastInChapter = lastInPara && pIndex === paragraphs.length - 1;
        tokens.push({
          text: word,
          chapterIndex,
          paragraphEnd: lastInPara,
          chapterEnd: lastInChapter,
          sentenceEnd: SENTENCE_END.test(word),
        });
      });
    });
  });
  return tokens;
}

export function sentenceStart(tokens, index) {
  let i = Math.max(0, Math.min(index, tokens.length - 1));
  while (i > 0 && !tokens[i - 1].sentenceEnd && !tokens[i - 1].paragraphEnd) i--;
  return i;
}

export function nextSentenceIndex(tokens, index) {
  if (!tokens.length) return 0;
  let i = Math.max(0, index);
  if (i >= tokens.length - 1) return tokens.length - 1;
  // If we are at a sentence end, move forward one then find the following start.
  if (tokens[i].sentenceEnd || tokens[i].paragraphEnd) i++;
  while (i < tokens.length - 1 && !tokens[i].sentenceEnd && !tokens[i].paragraphEnd) i++;
  return Math.min(i + (tokens[i].sentenceEnd || tokens[i].paragraphEnd ? 1 : 0), tokens.length - 1);
}

export function prevSentenceIndex(tokens, index) {
  if (!tokens.length) return 0;
  const start = sentenceStart(tokens, index);
  if (index > start) return start;
  if (start === 0) return 0;
  return sentenceStart(tokens, start - 1);
}
