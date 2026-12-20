const DB_NAME = "rsvp-reader";
const DB_VERSION = 1;
const SETTINGS_KEY = "rsvp-settings";

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("books")) db.createObjectStore("books", { keyPath: "id" });
      if (!db.objectStoreNames.contains("progress")) db.createObjectStore("progress", { keyPath: "bookId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function saveBook(book) {
  const db = await openDb();
  const tx = db.transaction("books", "readwrite");
  tx.objectStore("books").put(book);
  await txDone(tx);
  db.close();
}

export async function getBook(id) {
  const db = await openDb();
  const tx = db.transaction("books", "readonly");
  const req = tx.objectStore("books").get(id);
  const book = await requestValue(req);
  db.close();
  return book || null;
}

export async function listBooks() {
  const db = await openDb();
  const tx = db.transaction("books", "readonly");
  const req = tx.objectStore("books").getAll();
  const books = (await requestValue(req)) || [];
  db.close();
  return books.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function saveProgress(bookId, index) {
  const db = await openDb();
  const tx = db.transaction("progress", "readwrite");
  tx.objectStore("progress").put({ bookId, index, updatedAt: Date.now() });
  await txDone(tx);
  db.close();
}

export async function getProgress(bookId) {
  const db = await openDb();
  const tx = db.transaction("progress", "readonly");
  const req = tx.objectStore("progress").get(bookId);
  const row = await requestValue(req);
  db.close();
  return row ? row.index : 0;
}

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { wpm: 300, ramp: false, lastBookId: null };
    const parsed = JSON.parse(raw);
    return {
      wpm: parsed.wpm || 300,
      ramp: Boolean(parsed.ramp),
      lastBookId: parsed.lastBookId || null,
    };
  } catch {
    return { wpm: 300, ramp: false, lastBookId: null };
  }
}

export function saveSettings(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function requestValue(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
