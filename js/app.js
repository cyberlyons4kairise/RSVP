import { splitOrp } from "./orp.js";
import {
  chaptersFromMarkdown,
  chaptersFromPlain,
  nextSentenceIndex,
  prevSentenceIndex,
  tokenizeChapters,
} from "./tokenize.js";
import { clampWpm, delayMs, effectiveWpm, formatDuration, remainingMs } from "./pacing.js";
import { parseEpub } from "./epub.js";
import {
  getBook,
  getProgress,
  listBooks,
  loadSettings,
  saveBook,
  saveProgress,
  saveSettings,
} from "./storage.js";
import { SAMPLE_BOOK } from "./sample.js";

const els = {
  app: document.getElementById("app"),
  stage: document.getElementById("stage"),
  hint: document.getElementById("stage-hint"),
  bookTitle: document.getElementById("book-title"),
  chapterTitle: document.getElementById("chapter-title"),
  wordRow: document.getElementById("word-row"),
  left: document.getElementById("word-left"),
  orp: document.getElementById("word-orp"),
  right: document.getElementById("word-right"),
  playBtn: document.getElementById("btn-play"),
  playGlyph: document.getElementById("play-glyph"),
  playLabel: document.getElementById("play-label"),
  wpmSlider: document.getElementById("wpm-slider"),
  wpmReadout: document.getElementById("wpm-readout"),
  rampBtn: document.getElementById("btn-ramp"),
  progress: document.getElementById("progress-slider"),
  posLabel: document.getElementById("pos-label"),
  timeLeft: document.getElementById("time-left"),
  fileInput: document.getElementById("file-input"),
  pastePanel: document.getElementById("paste-panel"),
  pasteBox: document.getElementById("paste-box"),
  libraryList: document.getElementById("library-list"),
  chapterList: document.getElementById("chapter-list"),
  dropOverlay: document.getElementById("drop-overlay"),
  toast: document.getElementById("toast"),
  backdrop: document.getElementById("drawer-backdrop"),
};

const state = {
  book: null,
  tokens: [],
  index: 0,
  playing: false,
  wpm: 300,
  ramp: false,
  rampWords: 0,
  timer: null,
  persistTimer: null,
  drawer: null,
  toastTimer: null,
};

init().catch((err) => {
  console.error(err);
  showToast(err.message || "Could not start the reader.");
});

async function init() {
  bindUi();
  const settings = loadSettings();
  state.wpm = clampWpm(settings.wpm);
  state.ramp = Boolean(settings.ramp);
  syncSettingsUi();

  await saveBook({ ...SAMPLE_BOOK, updatedAt: Date.now() });
  const lastId = settings.lastBookId;
  const restored = lastId ? await getBook(lastId) : null;
  await openBook(restored || SAMPLE_BOOK, { resume: true });

  if (document.fonts?.ready) {
    document.fonts.ready.then(() => {
      fitWord();
      lockOrp();
    }).catch(() => {});
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

function bindUi() {
  document.getElementById("btn-library").addEventListener("click", () => openDrawer("library"));
  document.getElementById("btn-chapters").addEventListener("click", () => openDrawer("chapters"));
  document.getElementById("btn-help").addEventListener("click", () => openDrawer("help"));
  document.getElementById("btn-pick-file").addEventListener("click", () => els.fileInput.click());
  document.getElementById("btn-paste").addEventListener("click", () => {
    els.pastePanel.classList.remove("hidden");
    els.pasteBox.focus();
  });
  document.getElementById("btn-clipboard").addEventListener("click", readClipboard);
  document.getElementById("btn-paste-load").addEventListener("click", loadPasted);
  document.getElementById("btn-sent-back").addEventListener("click", () => stepSentence(-1));
  document.getElementById("btn-word-back").addEventListener("click", () => stepWord(-1));
  document.getElementById("btn-word-fwd").addEventListener("click", () => stepWord(1));
  document.getElementById("btn-sent-fwd").addEventListener("click", () => stepSentence(1));
  document.getElementById("btn-play").addEventListener("click", togglePlay);
  document.getElementById("btn-slower").addEventListener("click", () => setWpm(state.wpm - 25));
  document.getElementById("btn-faster").addEventListener("click", () => setWpm(state.wpm + 25));
  els.rampBtn.addEventListener("click", toggleRamp);
  els.wpmSlider.addEventListener("input", () => setWpm(els.wpmSlider.value));
  els.progress.addEventListener("input", () => {
    pause();
    seek(Number(els.progress.value));
  });
  els.fileInput.addEventListener("change", () => {
    const file = els.fileInput.files && els.fileInput.files[0];
    if (file) loadFile(file);
    els.fileInput.value = "";
  });

  els.stage.addEventListener("click", onStageTap);
  els.backdrop.addEventListener("click", closeDrawers);
  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", closeDrawers);
  });

  document.addEventListener("keydown", onKey);
  window.addEventListener("resize", () => {
    fitWord();
    lockOrp();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") persistNow();
  });
  window.addEventListener("pagehide", persistNow);

  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth++;
    els.dropOverlay.classList.remove("hidden");
  });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("dragleave", (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) els.dropOverlay.classList.add("hidden");
  });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    els.dropOverlay.classList.add("hidden");
    const file = e.dataTransfer?.files?.[0];
    if (file) loadFile(file);
  });
}

function onStageTap(e) {
  if (state.drawer) return;
  if (state.playing) {
    pause();
    els.app.classList.add("reveal");
    return;
  }
  togglePlay();
}

function onKey(e) {
  const tag = (e.target && e.target.tagName) || "";
  if (tag === "TEXTAREA" || tag === "INPUT") {
    if (e.key === "Escape") closeDrawers();
    return;
  }
  if (e.key === " " || e.code === "Space") {
    e.preventDefault();
    togglePlay();
  } else if (e.key === "ArrowLeft") {
    e.preventDefault();
    if (e.shiftKey) stepSentence(-1);
    else stepWord(-1);
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    if (e.shiftKey) stepSentence(1);
    else stepWord(1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    setWpm(state.wpm + 25);
  } else if (e.key === "ArrowDown") {
    e.preventDefault();
    setWpm(state.wpm - 25);
  } else if (e.key === "f" || e.key === "F") {
    toggleFullscreen();
  } else if (e.key === "?" || (e.shiftKey && e.key === "/")) {
    openDrawer("help");
  } else if (e.key === "Escape") {
    closeDrawers();
  }
}

async function openBook(book, { resume = true } = {}) {
  pause();
  state.book = book;
  state.tokens = tokenizeChapters(book.chapters || []);
  const saved = resume ? await getProgress(book.id) : 0;
  state.index = Math.max(0, Math.min(saved || 0, Math.max(0, state.tokens.length - 1)));
  state.rampWords = 0;
  els.bookTitle.textContent = book.title || "Untitled";
  els.progress.max = String(Math.max(0, state.tokens.length - 1));
  persistSettings();
  render();
  renderChapters();
  closeDrawers();
}

async function loadFile(file) {
  try {
    showToast(`Opening ${file.name}…`);
    const name = file.name || "Book";
    const lower = name.toLowerCase();
    let book;
    if (lower.endsWith(".epub") || file.type === "application/epub+zip") {
      const parsed = await parseEpub(file);
      book = makeBook(parsed.title, "epub", parsed.chapters);
    } else if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
      const text = await file.text();
      book = makeBook(stripExt(name), "md", chaptersFromMarkdown(text, stripExt(name)));
    } else {
      const text = await file.text();
      book = makeBook(stripExt(name), "txt", chaptersFromPlain(text, stripExt(name)));
    }
    if (!book.chapters.length) throw new Error("That file had no readable text.");
    book.updatedAt = Date.now();
    await saveBook(book);
    await saveProgress(book.id, 0);
    await openBook(book, { resume: false });
    showToast(`Loaded ${book.title}`);
  } catch (err) {
    console.error(err);
    showToast(err.message || "Could not read that file.");
  }
}

async function loadPasted() {
  const text = els.pasteBox.value.trim();
  if (!text) {
    showToast("Paste some text first.");
    return;
  }
  const book = makeBook("Pasted text", "paste", chaptersFromPlain(text, "Pasted text"));
  book.updatedAt = Date.now();
  await saveBook(book);
  await saveProgress(book.id, 0);
  await openBook(book, { resume: false });
  els.pasteBox.value = "";
}

async function readClipboard() {
  try {
    if (!navigator.clipboard || !navigator.clipboard.readText) throw new Error("blocked");
    const text = (await navigator.clipboard.readText()).trim();
    if (!text) throw new Error("empty");
    els.pasteBox.value = text;
    await loadPasted();
  } catch {
    els.pastePanel.classList.remove("hidden");
    els.pasteBox.focus();
    showToast("Clipboard is blocked here. Paste into the box instead.");
  }
}

function makeBook(title, kind, chapters) {
  return {
    id: `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: title || "Untitled",
    kind,
    chapters,
    updatedAt: Date.now(),
  };
}

function togglePlay() {
  if (state.playing) pause();
  else play();
}

function play() {
  if (!state.tokens.length) return;
  if (state.index >= state.tokens.length - 1) state.index = 0;
  state.playing = true;
  state.rampWords = 0;
  els.app.classList.add("playing");
  els.app.classList.remove("reveal");
  els.hint.textContent = "";
  updatePlayButton();
  schedule();
}

function pause() {
  state.playing = false;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  els.app.classList.remove("playing");
  els.app.classList.remove("reveal");
  els.hint.textContent = "Tap to read";
  updatePlayButton();
  persistSoon();
}

function schedule() {
  if (!state.playing) return;
  const token = state.tokens[state.index];
  const wpm = effectiveWpm(state.wpm, state.ramp, state.rampWords);
  const wait = delayMs(token, wpm);
  updateWpmReadout(wpm);
  state.timer = setTimeout(() => {
    if (!state.playing) return;
    if (state.index >= state.tokens.length - 1) {
      pause();
      return;
    }
    state.index += 1;
    state.rampWords += 1;
    render();
    persistSoon();
    schedule();
  }, wait);
}

function stepWord(delta) {
  pause();
  seek(state.index + delta);
}

function stepSentence(dir) {
  pause();
  if (!state.tokens.length) return;
  const next = dir < 0 ? prevSentenceIndex(state.tokens, state.index) : nextSentenceIndex(state.tokens, state.index);
  seek(next);
}

function seek(index) {
  if (!state.tokens.length) return;
  state.index = Math.max(0, Math.min(index, state.tokens.length - 1));
  render();
  persistSoon();
}

function setWpm(value) {
  state.wpm = clampWpm(value);
  syncSettingsUi();
  persistSettings();
  renderMeta();
  if (state.playing) {
    if (state.timer) clearTimeout(state.timer);
    schedule();
  }
}

function toggleRamp() {
  state.ramp = !state.ramp;
  state.rampWords = 0;
  syncSettingsUi();
  persistSettings();
}

function render() {
  const token = state.tokens[state.index];
  const parts = splitOrp(token ? token.text : "");
  els.left.textContent = parts.left;
  els.orp.textContent = parts.orp;
  els.right.textContent = parts.right;
  els.wordRow.dataset.word = token ? token.text : "";
  els.wordRow.dataset.orp = parts.orp;
  fitWord();
  lockOrp();
  renderMeta();
}

function renderMeta() {
  const total = state.tokens.length;
  const chapter = currentChapter();
  els.chapterTitle.textContent = chapter ? chapter.title : "Ready";
  els.posLabel.textContent = total ? `${state.index + 1} / ${total}` : "0 / 0";
  els.progress.value = String(state.index);
  const wpm = effectiveWpm(state.wpm, state.ramp && state.playing, state.rampWords);
  els.timeLeft.textContent = `${formatDuration(remainingMs(state.tokens, state.index, wpm))} left`;
  updateWpmReadout(state.playing ? wpm : state.wpm);
}

function currentChapter() {
  const token = state.tokens[state.index];
  if (!token || !state.book) return null;
  return state.book.chapters[token.chapterIndex] || null;
}

function textWidth(el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect().width;
}

function fitWord() {
  els.wordRow.style.fontSize = "";
  els.wordRow.style.transform = "translateX(0)";
  const half = els.wordRow.clientWidth / 2 - 6;
  let size = parseFloat(getComputedStyle(els.wordRow).fontSize);
  const side = () => {
    const orpHalf = textWidth(els.orp) / 2;
    return Math.max(textWidth(els.left) + orpHalf, textWidth(els.right) + orpHalf);
  };
  while (side() > half && size > 22) {
    size -= 1;
    els.wordRow.style.fontSize = `${size}px`;
  }
}

function lockOrp() {
  els.wordRow.style.transform = "translateX(0)";
  const row = els.wordRow.getBoundingClientRect();
  const orp = els.orp.getBoundingClientRect();
  if (!orp.width) return;
  const target = row.left + row.width / 2;
  const current = orp.left + orp.width / 2;
  els.wordRow.style.transform = `translateX(${target - current}px)`;
}

function updatePlayButton() {
  els.playGlyph.textContent = state.playing ? "❚❚" : "▶";
  els.playLabel.textContent = state.playing ? "Pause" : "Play";
  els.playBtn.setAttribute("aria-label", state.playing ? "Pause" : "Play");
}

function updateWpmReadout(wpm) {
  els.wpmReadout.textContent = `⚡ ${wpm}wpm`;
}

function syncSettingsUi() {
  els.wpmSlider.value = String(state.wpm);
  els.rampBtn.setAttribute("aria-pressed", state.ramp ? "true" : "false");
  updateWpmReadout(state.wpm);
}

async function openDrawer(name) {
  pause();
  state.drawer = name;
  els.backdrop.classList.remove("hidden");
  document.getElementById("library-drawer").classList.toggle("hidden", name !== "library");
  document.getElementById("chapters-drawer").classList.toggle("hidden", name !== "chapters");
  document.getElementById("help-drawer").classList.toggle("hidden", name !== "help");
  if (name === "library") await renderLibrary();
  if (name === "chapters") renderChapters();
}

function closeDrawers() {
  state.drawer = null;
  els.backdrop.classList.add("hidden");
  document.getElementById("library-drawer").classList.add("hidden");
  document.getElementById("chapters-drawer").classList.add("hidden");
  document.getElementById("help-drawer").classList.add("hidden");
}

async function renderLibrary() {
  const books = await listBooks();
  els.libraryList.innerHTML = "";
  if (!books.length) {
    const li = document.createElement("li");
    li.textContent = "No books yet.";
    els.libraryList.appendChild(li);
    return;
  }
  for (const book of books) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    if (state.book && book.id === state.book.id) btn.classList.add("current");
    const title = document.createElement("span");
    title.textContent = book.title;
    const meta = document.createElement("span");
    meta.className = "meta";
    const progress = await getProgress(book.id);
    const count = tokenizeChapters(book.chapters || []).length;
    meta.textContent = `${book.chapters.length} chapter${book.chapters.length === 1 ? "" : "s"} · word ${Math.min(progress + 1, count)} of ${count}`;
    btn.append(title, meta);
    btn.addEventListener("click", () => openBook(book, { resume: true }));
    li.appendChild(btn);
    els.libraryList.appendChild(li);
  }
}

function renderChapters() {
  els.chapterList.innerHTML = "";
  if (!state.book) return;
  const current = state.tokens[state.index]?.chapterIndex ?? 0;
  state.book.chapters.forEach((chapter, i) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    if (i === current) btn.classList.add("current");
    const title = document.createElement("span");
    title.textContent = chapter.title || `Chapter ${i + 1}`;
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = i === current ? "Current chapter" : `Chapter ${i + 1}`;
    btn.append(title, meta);
    btn.addEventListener("click", () => jumpToChapter(i));
    li.appendChild(btn);
    els.chapterList.appendChild(li);
  });
}

function jumpToChapter(chapterIndex) {
  const idx = state.tokens.findIndex((token) => token.chapterIndex === chapterIndex);
  if (idx >= 0) seek(idx);
  closeDrawers();
}

function persistSettings() {
  saveSettings({
    wpm: state.wpm,
    ramp: state.ramp,
    lastBookId: state.book ? state.book.id : null,
  });
}

function persistSoon() {
  if (state.persistTimer) clearTimeout(state.persistTimer);
  state.persistTimer = setTimeout(persistNow, 200);
}

function persistNow() {
  if (!state.book) return;
  persistSettings();
  saveProgress(state.book.id, state.index).catch(() => {});
}

function toggleFullscreen() {
  const root = document.documentElement;
  if (!document.fullscreenElement) root.requestFullscreen?.().catch(() => {});
  else document.exitFullscreen?.().catch(() => {});
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.remove("hidden");
  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 2600);
}

function stripExt(name) {
  return String(name).replace(/\.[^.]+$/, "") || "Untitled";
}

window.__rsvp = {
  getState: () => ({
    index: state.index,
    playing: state.playing,
    wpm: state.wpm,
    ramp: state.ramp,
    title: state.book?.title,
    chapter: currentChapter()?.title,
    word: state.tokens[state.index]?.text,
    chapters: state.book?.chapters?.map((c) => c.title) || [],
    tokenCount: state.tokens.length,
  }),
  orpBox: () => els.orp.getBoundingClientRect(),
};
