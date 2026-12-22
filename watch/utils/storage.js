// Утилита хранения данных на часах (UTF-8, без лимита String.fromCharCode.apply)

const STORAGE_INDEX_FILE = "examelf_index.json";
const STORAGE_SETTINGS_FILE = "examelf_settings.json";
const NOTE_PREFIX = "ee_n_";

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

export function writeText(filename, text) {
  try {
    const bytes = strToUtf8Bytes(text);
    const f = hmFS.open(filename, hmFS.O_CREAT | hmFS.O_RDWR | hmFS.O_TRUNC);
    hmFS.seek(f, 0, hmFS.SEEK_SET);
    hmFS.write(f, bytes.buffer, 0, bytes.byteLength);
    hmFS.close(f);
    return true;
  } catch (e) {
    console.log("writeText err", filename, e);
    return false;
  }
}

export function readText(filename) {
  try {
    const [stat, err] = hmFS.stat(filename);
    if (err !== 0 || !stat || stat.size === 0) return null;
    const buf = new Uint8Array(stat.size);
    const f = hmFS.open(filename, hmFS.O_RDONLY);
    hmFS.seek(f, 0, hmFS.SEEK_SET);
    hmFS.read(f, buf.buffer, 0, stat.size);
    hmFS.close(f);
    return utf8BytesToStr(buf);
  } catch (e) {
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
  writeText(STORAGE_INDEX_FILE, JSON.stringify(titles));
}

function noteFilename(index) {
  return `${NOTE_PREFIX}${index}.txt`;
}

export function saveNoteContent(index, text) {
  return writeText(noteFilename(index), text);
}

export function loadNoteContent(index) {
  return readText(noteFilename(index));
}

export function removeNoteContent(index) {
  removeFile(noteFilename(index));
}
