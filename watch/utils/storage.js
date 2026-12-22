// Хранилище ExamElf+ на часах (UTF-8, проверка title/hash, защита от старого кэша)

const STORAGE_INDEX_FILE = "examelf_index.json";
const STORAGE_META_FILE = "examelf_meta.json";
const STORAGE_SETTINGS_FILE = "examelf_settings.json";
const NOTE_PREFIX = "ee_n_";
const NOTE_META_PREFIX = "ee_m_";

export const DEFAULT_SETTINGS = {
  fontSize: 18,
  contrastIdx: 0, // 0 = белый, 1 = мягкий серый, 2 = тёплый янтарный, 3 = тусклый серый
  keepScreenOn: true,
  lastTitle: "",
  lastIndex: -1,
};

export const CONTRAST_COLORS = [0xffffff, 0xc8c8c8, 0xffd580, 0x808080];
export const CONTRAST_LABELS = ["Яркий белый", "Мягкий серый", "Тёплый жёлтый", "Тусклый ночной"];

function strToUtf8Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const c2 = str.charCodeAt(++i);
      const cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return new Uint8Array(out);
}

function utf8BytesToStr(bytes) {
  let out = "";
  let i = 0;
  const len = bytes.length;
  while (i < len) {
    const b1 = bytes[i++];
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
    } else if ((b1 & 0xe0) === 0xc0 && i < len) {
      const b2 = bytes[i++];
      out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
    } else if ((b1 & 0xf0) === 0xe0 && i + 1 < len) {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      out += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
    } else if ((b1 & 0xf8) === 0xf0 && i + 2 < len) {
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const b4 = bytes[i++];
      let cp = ((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f);
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

export function hashKey(text) {
  // Стабильный FNV-1a 32-bit hex (для имён файлов кэша — не зависит от позиции вкладки!)
  let h = 0x811c9dc5;
  const str = String(text || "");
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  let h2 = 0x9e3779b9;
  for (let i = str.length - 1; i >= 0; i--) {
    h2 ^= str.charCodeAt(i);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return (h >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

function closeQuietly(fd) {
  try {
    if (fd !== undefined && fd !== null && fd >= 0) {
      hmFS.close(fd);
    }
  } catch (e) {}
}

export function writeText(filename, text) {
  let f = -1;
  try {
    const bytes = strToUtf8Bytes(text);
    f = hmFS.open(filename, hmFS.O_CREAT | hmFS.O_RDWR | hmFS.O_TRUNC);
    if (f < 0) return false;
    hmFS.seek(f, 0, hmFS.SEEK_SET);
    hmFS.write(f, bytes.buffer, 0, bytes.byteLength);
    closeQuietly(f);
    f = -1;
    return true;
  } catch (e) {
    closeQuietly(f);
    console.log("writeText err", filename, e);
    return false;
  }
}

export function readText(filename) {
  let f = -1;
  try {
    const [stat, err] = hmFS.stat(filename);
    if (err !== 0 || !stat || stat.size < 0) return null;
    if (stat.size === 0) return "";
    const buf = new Uint8Array(stat.size);
    f = hmFS.open(filename, hmFS.O_RDONLY);
    if (f < 0) return null;
    hmFS.seek(f, 0, hmFS.SEEK_SET);
    hmFS.read(f, buf.buffer, 0, stat.size);
    closeQuietly(f);
    f = -1;
    return utf8BytesToStr(buf);
  } catch (e) {
    closeQuietly(f);
    console.log("readText err", filename, e);
    return null;
  }
}

export function removeFile(filename) {
  try {
    hmFS.remove(filename);
  } catch (e) {}
}

export function loadSettings() {
  const raw = readText(STORAGE_SETTINGS_FILE);
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
    };
  } catch (e) {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  writeText(STORAGE_SETTINGS_FILE, JSON.stringify(settings));
}

export function applyScreenKeep(enabled) {
  try {
    if (hmApp.setScreenKeep) {
      hmApp.setScreenKeep(!!enabled);
    }
  } catch (e) {}
  try {
    if (enabled) {
      if (hmSetting.setBrightScreen) {
        hmSetting.setBrightScreen(600);
      }
    } else {
      if (hmSetting.setBrightScreenCancel) {
        hmSetting.setBrightScreenCancel();
      }
    }
  } catch (e) {}
}

export function loadIndex() {
  const raw = readText(STORAGE_INDEX_FILE);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

export function saveIndex(titles) {
  return writeText(STORAGE_INDEX_FILE, JSON.stringify(titles));
}

export function loadMeta() {
  const raw = readText(STORAGE_META_FILE);
  if (!raw) return { version: "", hashes: {}, count: 0 };
  try {
    const parsed = JSON.parse(raw);
    return {
      version: parsed.version || "",
      hashes: parsed.hashes && typeof parsed.hashes === "object" ? parsed.hashes : {},
      count: typeof parsed.count === "number" ? parsed.count : 0,
    };
  } catch (e) {
    return { version: "", hashes: {}, count: 0 };
  }
}

export function saveMeta(meta) {
  return writeText(STORAGE_META_FILE, JSON.stringify(meta));
}

function legacyNoteFilename(index) {
  return `${NOTE_PREFIX}${index}.txt`;
}

function noteFilenameByTitle(title) {
  return `${NOTE_PREFIX}${hashKey(title)}.txt`;
}

function noteMetaFilenameByTitle(title) {
  return `${NOTE_META_PREFIX}${hashKey(title)}.json`;
}

export function cleanupLegacyIndexFiles(maxCount) {
  // Удаляем старые позиционные файлы кэша v1.0.0 (ee_n_0.txt, ee_n_1.txt, ...),
  // из-за которых содержимое тестовых вкладок "прилипало" к новым вкладкам.
  const limit = Math.max(Number(maxCount) || 0, 100);
  for (let i = 0; i < limit; i++) {
    removeFile(legacyNoteFilename(i));
  }
}

export function saveNoteRecord(title, content, serverHash = "") {
  const contentFile = noteFilenameByTitle(title);
  const metaFile = noteMetaFilenameByTitle(title);
  const ok = writeText(contentFile, content);
  if (!ok) return false;
  const meta = {
    title: String(title || ""),
    hash: String(serverHash || ""),
    len: String(content || "").length,
  };
  return writeText(metaFile, JSON.stringify(meta));
}

export function loadNoteRecord(title, expectedHash = "") {
  const rawMeta = readText(noteMetaFilenameByTitle(title));
  if (!rawMeta) return null;
  let meta;
  try {
    meta = JSON.parse(rawMeta);
  } catch (e) {
    return null;
  }
  // Критически важная проверка: название должно ТОЧНО совпадать!
  if (!meta || meta.title !== String(title || "")) {
    return null;
  }
  // Если сервер прислал hash для этой вкладки, а в кэше он другой — кэш устарел!
  if (expectedHash && meta.hash && meta.hash !== expectedHash) {
    return null;
  }
  if (expectedHash && !meta.hash) {
    return null;
  }
  const content = readText(noteFilenameByTitle(title));
  if (content === null) return null;
  if (typeof meta.len === "number" && content.length !== meta.len) {
    return null;
  }
  return {
    title: meta.title,
    hash: meta.hash || "",
    content,
  };
}

export function removeNoteRecord(title) {
  removeFile(noteFilenameByTitle(title));
  removeFile(noteMetaFilenameByTitle(title));
}

export function saveOfflineNote(title, content) {
  return saveNoteRecord("__offline__", `${title}\u0000${content}`, "") &&
    writeText(`${NOTE_PREFIX}off_t.txt`, String(title || "")) &&
    writeText(`${NOTE_PREFIX}off_c.txt`, String(content || ""));
}

export function loadOfflineNote() {
  const title = readText(`${NOTE_PREFIX}off_t.txt`);
  const content = readText(`${NOTE_PREFIX}off_c.txt`);
  if (content === null) return null;
  return { title: title || "Офлайн", content };
}
