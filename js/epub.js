import { chaptersFromExtracted, normalizeText } from "./tokenize.js";

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "NAV", "TEMPLATE"]);
const BLOCK_TAGS = new Set([
  "P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "BLOCKQUOTE",
  "SECTION", "ARTICLE", "HEADER", "FOOTER", "TR", "PRE", "FIGCAPTION",
  "DT", "DD", "HR", "FIGURE", "ASIDE", "MAIN",
]);

export async function parseEpub(file) {
  if (!window.JSZip) throw new Error("EPUB reader failed to load.");
  const zip = await window.JSZip.loadAsync(file);
  const containerXml = await readZipText(zip, "META-INF/container.xml");
  if (!containerXml) throw new Error("This EPUB is missing META-INF/container.xml.");

  const container = parseXml(containerXml);
  const rootfile = firstByLocalName(container, "rootfile");
  const opfPath = rootfile?.getAttribute("full-path");
  if (!opfPath) throw new Error("Could not find the EPUB package file.");

  const opfXml = await readZipText(zip, opfPath);
  if (!opfXml) throw new Error("Could not read the EPUB package file.");
  const opf = parseXml(opfXml);
  const opfDir = dirName(opfPath);

  const title = textOfLocal(opf, "title") || file.name.replace(/\.epub$/i, "") || "EPUB";
  const manifest = new Map();
  [...opf.getElementsByTagName("*")].forEach((item) => {
    if (localName(item) !== "item" || !item.getAttribute("href")) return;
    const id = item.getAttribute("id");
    const href = item.getAttribute("href");
    if (!id || !href) return;
    manifest.set(id, {
      href,
      type: (item.getAttribute("media-type") || "").toLowerCase(),
      props: item.getAttribute("properties") || "",
    });
  });

  const spineIds = [...opf.getElementsByTagName("*")]
    .filter((ref) => localName(ref) === "itemref")
    .map((ref) => ref.getAttribute("idref"))
    .filter(Boolean);

  const tocTitles = await loadTocTitles(zip, opf, manifest, opfDir);
  const chapters = [];

  for (const id of spineIds) {
    const item = manifest.get(id);
    if (!item) continue;
    if (!isDocument(item)) continue;
    const path = resolvePath(opfDir, item.href);
    const html = await readZipText(zip, path);
    if (!html) continue;
    const extracted = extractHtml(html);
    if (!extracted.text.trim()) continue;
    const tocTitle = tocTitles.get(normalizeHref(path)) || tocTitles.get(normalizeHref(item.href));
    const chapterTitle = tocTitle || extracted.title || `Chapter ${chapters.length + 1}`;
    chapters.push(chaptersFromExtracted(chapterTitle, extracted.text));
  }

  if (!chapters.length) throw new Error("No readable chapters were found in this EPUB.");
  return { title, chapters };
}

async function loadTocTitles(zip, opf, manifest, opfDir) {
  const titles = new Map();
  const navItem = [...manifest.values()].find((item) => /\bnav\b/.test(item.props));
  if (navItem) {
    const navPath = resolvePath(opfDir, navItem.href);
    const html = await readZipText(zip, navPath);
    if (html) {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const nav = doc.querySelector('nav[epub\\:type="toc"], nav[type="toc"], nav');
      (nav || doc).querySelectorAll("a[href]").forEach((a) => {
        const href = a.getAttribute("href") || "";
        const label = (a.textContent || "").replace(/\s+/g, " ").trim();
        if (!href || !label) return;
        titles.set(normalizeHref(href), label);
        titles.set(normalizeHref(resolvePath(dirName(navPath), href)), label);
      });
    }
  }

  const spineEl = [...opf.getElementsByTagName("*")].find((el) => localName(el) === "spine");
  const ncxId = spineEl?.getAttribute("toc");
  const ncxItem = (ncxId && manifest.get(ncxId)) || [...manifest.values()].find((item) => item.type.includes("ncx"));
  if (ncxItem) {
    const ncxPath = resolvePath(opfDir, ncxItem.href);
    const xml = await readZipText(zip, ncxPath);
    if (xml) {
      const ncx = parseXml(xml);
      [...ncx.getElementsByTagName("*")].forEach((point) => {
        if (localName(point) !== "navPoint") return;
        const label = textOfLocal(point, "text");
        const content = [...point.getElementsByTagName("*")].find((el) => localName(el) === "content");
        const src = content?.getAttribute("src");
        if (!label || !src) return;
        if (!titles.has(normalizeHref(src))) titles.set(normalizeHref(src), label);
        const resolved = normalizeHref(resolvePath(dirName(ncxPath), src));
        if (!titles.has(resolved)) titles.set(resolved, label);
      });
    }
  }
  return titles;
}

function extractHtml(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const heading = doc.querySelector("h1, h2, h3, title");
  const title = heading ? heading.textContent.replace(/\s+/g, " ").trim() : "";
  const blocks = [];
  let current = "";

  const flush = () => {
    const t = current.replace(/\s+/g, " ").trim();
    if (t) blocks.push(t);
    current = "";
  };

  const walk = (node) => {
    if (!node) return;
    if (node.nodeType === Node.TEXT_NODE) {
      current += node.nodeValue || "";
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.tagName;
    if (SKIP_TAGS.has(tag)) return;
    if (tag === "BR") {
      flush();
      return;
    }
    const block = BLOCK_TAGS.has(tag);
    if (block && current.trim()) flush();
    node.childNodes.forEach(walk);
    if (block) flush();
  };

  walk(doc.body || doc.documentElement);
  flush();
  return { title, text: normalizeText(blocks.join("\n\n")) };
}

function isDocument(item) {
  const type = item.type;
  if (type.includes("ncx") || type.includes("css") || type.startsWith("image/")) return false;
  if (/\bnav\b/.test(item.props)) return false;
  return (
    type.includes("html") ||
    type.includes("xml") ||
    /\.(xhtml|html|htm)$/i.test(item.href)
  );
}

async function readZipText(zip, path) {
  const clean = path.replace(/^\/+/, "");
  const file = zip.file(clean) || zip.file(decodeURIComponent(clean));
  if (!file) {
    const lower = clean.toLowerCase();
    const match = Object.keys(zip.files).find((name) => name.toLowerCase() === lower);
    if (!match) return "";
    return zip.files[match].async("string");
  }
  return file.async("string");
}

function parseXml(xml) {
  return new DOMParser().parseFromString(xml, "application/xml");
}

function localName(el) {
  return (el.localName || el.tagName || "").replace(/^.*:/, "").toLowerCase();
}

function firstByLocalName(root, name) {
  return [...root.getElementsByTagName("*")].find((el) => localName(el) === name) || null;
}

function textOfLocal(root, name) {
  const el = firstByLocalName(root, name);
  return el ? el.textContent.replace(/\s+/g, " ").trim() : "";
}

function dirName(path) {
  const i = path.lastIndexOf("/");
  return i === -1 ? "" : path.slice(0, i);
}

function resolvePath(baseDir, href) {
  const raw = decodeURIComponent(String(href).split("#")[0]);
  const parts = `${baseDir ? `${baseDir}/` : ""}${raw}`.split("/");
  const out = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

function normalizeHref(href) {
  return decodeURIComponent(String(href).split("#")[0]).replace(/^\.\//, "").toLowerCase();
}
