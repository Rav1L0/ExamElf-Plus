import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WATCH_DIR = path.resolve(__dirname, "..");

function createMockHmFs() {
  const files = new Map(); // name -> Buffer
  const fds = new Map();
  let nextFd = 10;

  const hmFS = {
    O_RDONLY: 1,
    O_WRONLY: 2,
    O_RDWR: 4,
    O_CREAT: 8,
    O_TRUNC: 16,
    SEEK_SET: 0,
    stat(name) {
      if (!files.has(name)) return [null, -1];
      return [{ size: files.get(name).length, mtime: 0 }, 0];
    },
    open(name, flags) {
      if ((flags & hmFS.O_CREAT) === 0 && !files.has(name)) return -1;
      if (!files.has(name) || (flags & hmFS.O_TRUNC) !== 0) {
        files.set(name, Buffer.alloc(0));
      }
      const fd = nextFd++;
      fds.set(fd, { name, pos: 0 });
      return fd;
    },
    seek(fd, pos) {
      const h = fds.get(fd);
      if (h) h.pos = pos;
    },
    write(fd, arrayBuf, offset, length) {
      const h = fds.get(fd);
      if (!h) return -1;
      const chunk = Buffer.from(arrayBuf, offset, length);
      const cur = files.get(h.name) || Buffer.alloc(0);
      const end = h.pos + length;
      const next = end > cur.length ? Buffer.alloc(end) : Buffer.from(cur);
      cur.copy(next, 0);
      chunk.copy(next, h.pos);
      files.set(h.name, next);
      h.pos = end;
      return length;
    },
    read(fd, arrayBuf, offset, length) {
      const h = fds.get(fd);
      if (!h) return -1;
      const cur = files.get(h.name) || Buffer.alloc(0);
      const target = Buffer.from(arrayBuf, offset, length);
      const copied = cur.copy(target, 0, h.pos, h.pos + length);
      h.pos += copied;
      return copied;
    },
    close(fd) {
      fds.delete(fd);
      return 0;
    },
    remove(name) {
      return files.delete(name) ? 0 : -1;
    },
  };

  return { hmFS, files, fds };
}

function createMockUi() {
  const widgets = [];
  let nextId = 1;
  return {
    widgets,
    hmUI: {
      widget: { TEXT: "TEXT", BUTTON: "BUTTON" },
      align: { CENTER_H: 1, CENTER_V: 2 },
      text_style: { WRAP: 1, ELLIPSIS: 2 },
      prop: { TEXT: "TEXT" },
      getTextLayout(text, opts) {
        return { width: opts.text_width, height: Math.max(24, Math.ceil(String(text || "").length / 18) * 20) };
      },
      createWidget(type, props) {
        const w = { id: nextId++, type, props: { ...props }, deleted: false };
        w.setProperty = (_k, v) => { w.props.text = v; };
        widgets.push(w);
        return w;
      },
      deleteWidget(w) {
        w.deleted = true;
      },
    },
  };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS  ${name}`);
}

// ---------- 1. Storage tests ----------
const mockFs = createMockHmFs();
globalThis.hmFS = mockFs.hmFS;
globalThis.hmApp = { setScreenKeep() {}, packageInfo: () => ({ appId: 1094821 }), goBack() {}, gotoPage() {}, setLayerY() {} };
globalThis.hmSetting = { setBrightScreen() {}, setBrightScreenCancel() {} };

const storage = await import(path.join(WATCH_DIR, "utils/storage.js"));

await test("UTF-8 round-trip (кириллица, спецсимволы, emoji, пустая строка)", () => {
  const samples = [
    "",
    "БД — совокупность взаимосвязанных данных!",
    "SELECT * FROM t WHERE a <> 1 AND b = 'тест' • 1234567890",
    "▶ ↻ ‹ › 😀",
    "А".repeat(3500),
  ];
  for (const s of samples) {
    assert.equal(storage.writeText("utf8.txt", s), true);
    assert.equal(storage.readText("utf8.txt"), s);
  }
  assert.equal(mockFs.fds.size, 0, "FD leak detected");
});

await test("Перезапись длинного файла коротким не оставляет мусор", () => {
  storage.writeText("trunc.txt", "Д".repeat(1200));
  storage.writeText("trunc.txt", "ОК");
  assert.equal(storage.readText("trunc.txt"), "ОК");
});

await test("Кэш по title+hash исключает попадание тестовых данных в новые вкладки", () => {
  // Имитируем старый позиционный кэш v1.0.0
  storage.writeText("ee_n_0.txt", "ТЕСТОВЫЕ ДАННЫЕ 1");
  storage.writeText("ee_n_1.txt", "ТЕСТОВЫЕ ДАННЫЕ 2");
  storage.writeText("ee_n_2.txt", "ТЕСТОВЫЕ ДАННЫЕ 3");
  storage.cleanupLegacyIndexFiles(120);
  assert.equal(storage.readText("ee_n_0.txt"), null);
  assert.equal(storage.readText("ee_n_1.txt"), null);
  assert.equal(storage.readText("ee_n_2.txt"), null);

  // Сохраняем новую вкладку с хэшем
  storage.saveNoteRecord("01 что так бд", "Новый текст про БД", "hash_v1");
  assert.equal(storage.loadNoteRecord("01 что так бд", "hash_v1")?.content, "Новый текст про БД");
  // Другое название — кэш не возвращается!
  assert.equal(storage.loadNoteRecord("01 Тест короткий", ""), null);
  // Изменился hash на сервере — кэш инвалидируется!
  assert.equal(storage.loadNoteRecord("01 что так бд", "hash_v2"), null);
  // Повреждённый метафайл — кэш безопасно игнорируется
  storage.writeText(`ee_m_${storage.hashKey("01 что так бд")}.json`, "{broken");
  assert.equal(storage.loadNoteRecord("01 что так бд", "hash_v1"), null);
});

await test("Офлайн-заметка сохраняет и title, и content", () => {
  storage.saveOfflineNote("Билет 42", "Ответ на билет 42");
  const off = storage.loadOfflineNote();
  assert.deepEqual(off, { title: "Билет 42", content: "Ответ на билет 42" });
});

// ---------- 2. MessageBuilder tests (handshake hang, timeout, listener leaks, chunking) ----------
globalThis.Logger = { getLogger: () => ({ log() {}, debug() {}, info() {}, warn() {}, error() {} }) };
globalThis.hmBle = {
  createConnect() {},
  disConnect() {},
  send() {},
  connectStatus: () => true,
};
globalThis.Buffer = Buffer;

import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { rollup } = require("/tmp/opencode/zeus_tools/node_modules/rollup");

async function bundleToTmp(entryPath, outName) {
  const bundle = await rollup({
    input: entryPath,
    plugins: [
      {
        name: "resolve-no-ext",
        resolveId(source, importer) {
          if (!importer || !source.startsWith(".")) return null;
          const base = path.resolve(path.dirname(importer), source);
          if (fs.existsSync(base) && fs.statSync(base).isFile()) return base;
          if (fs.existsSync(`${base}.js`)) return `${base}.js`;
          return null;
        },
      },
    ],
  });
  const outPath = path.join("/tmp/opencode", outName);
  await bundle.write({ file: outPath, format: "esm" });
  await bundle.close();
  return outPath;
}

const msgBundle = await bundleToTmp(path.join(WATCH_DIR, "shared/message.js"), "test_message_bundle.mjs");
const { MessageBuilder, MessageType, MessagePayloadType } = await import(`${msgBundle}?t=${Date.now()}`);

await test("MessageBuilder: потерянный handshake НЕ зависает навсегда, а делает таймаут + повторный Shake", async () => {
  let shakeCount = 0;
  globalThis.hmBle.send = (ab, len) => {
    const type = Buffer.from(ab, 0, len).readUInt16LE(2);
    if (type === MessageType.Shake) shakeCount++;
  };
  const mb = new MessageBuilder({ appId: 1094821 });
  mb.connect();
  assert.equal(shakeCount, 1);

  await assert.rejects(
    () => mb.request({ method: "LIST_FILES" }, { timeout: 80 }),
    /handshake/i
  );
  assert.ok(shakeCount >= 3, `Expected shake retries, got ${shakeCount}`);
  assert.equal(mb.count("response"), 0);
  assert.equal(mb.count("error"), 0);
});

await test("MessageBuilder: таймаут обычного запроса не оставляет висящих слушателей и сессий", async () => {
  const mb = new MessageBuilder({ appId: 1094821 });
  mb.shakeDone = true;
  mb.appSidePort = 5;
  mb.waitingShakePromise = Promise.resolve();
  globalThis.hmBle.send = () => {};

  await assert.rejects(
    () => mb.request({ method: "GET_PART", name: "a", part: 1 }, { timeout: 60 }),
    /Timed out/i
  );
  assert.equal(mb.count("response"), 0);
  assert.equal(mb.count("error"), 0);
});

await test("MessageBuilder: многочастная передача (>3500 байт) не перезаписывает чанки", () => {
  const side = new MessageBuilder({ appId: 1094821 });
  side.shakeDone = true;
  side.appSidePort = 7;
  side.isDevice = false;

  const received = [];
  const packets = [];
  side.sendMsg = (buf) => packets.push(Buffer.from(buf));

  const big = "БД-".repeat(1600); // > 6000 байт UTF-8 -> 5+ чанков по 1500
  side.sendJson({ requestId: 42, json: { ok: true, content: big }, type: MessagePayloadType.Response });
  assert.ok(packets.length >= 4, `Expected >=4 chunks, got ${packets.length}`);

  const device = new MessageBuilder({ appId: 1094821 });
  device.on("response", (full) => received.push(device.buf2Json(full.payload)));
  for (const pkt of packets) {
    device.onMessage(pkt);
  }
  assert.equal(received.length, 1);
  assert.equal(received[0].content, big);
  assert.equal(device.sessionMgr.sessions.size, 0);
});

// ---------- 3. Page lifecycle tests (stale state / infinite loading regression!) ----------
const loadPageDef = (relPath, mbOverride) => {
  let capturedDef = null;
  globalThis.getApp = () => ({ _options: { globalData: { messageBuilder: mbOverride } } });
  globalThis.Page = (def) => { capturedDef = def; };
  // Load via data-URL import with cache bust so we evaluate the real ESM file
  const code = fs.readFileSync(path.join(WATCH_DIR, relPath), "utf8")
    .replace('from "../utils/storage"', `from "${path.join(WATCH_DIR, "utils/storage.js")}"`);
  const tmpFile = path.join("/tmp/opencode", `test_${path.basename(relPath, ".js")}.mjs`);
  fs.mkdirSync("/tmp/opencode", { recursive: true });
  fs.writeFileSync(tmpFile, code);
  return import(`${tmpFile}?t=${Date.now()}${Math.random()}`).then(() => capturedDef);
};

await test("note.js: повторное открытие вкладки после выхода во время загрузки НЕ застревает на 'Загрузка...'", async () => {
  const ui = createMockUi();
  globalThis.hmUI = ui.hmUI;

  let callCount = 0;
  let resolveFirst = null;
  const fakeMb = {
    request(payload) {
      callCount++;
      if (callCount === 1) {
        return new Promise((res) => { resolveFirst = res; });
      }
      return Promise.resolve({
        ok: true,
        title: payload.name,
        hash: "h2",
        current_part: 1,
        total_parts: 1,
        content: "Свежий ответ на второй вопрос!",
      });
    },
  };

  const noteDef = await loadPageDef("pages/note.js", fakeMb);
  const inst1 = Object.create(noteDef);
  inst1.onInit(JSON.stringify({ title: "01 вопрос", hash: "h1", fromOffline: false }));
  inst1.build();
  assert.equal(inst1.state.loading, true);
  // Пользователь выходит назад ДО ответа первого запроса
  inst1.onDestroy();
  assert.equal(inst1.state.destroyed, true);

  // Пользователь сразу открывает ДРУГУЮ вкладку (Zepp OS переиспользует prototype state!)
  const inst2 = Object.create(noteDef);
  inst2.onInit(JSON.stringify({ title: "02 вопрос", hash: "h2", fromOffline: false }));
  assert.equal(inst2.state.destroyed, false, "destroyed must reset on onInit");
  assert.equal(inst2.state.loading, false, "loading must reset on onInit");
  inst2.build();

  // Старый ответ приходит поздно — не должен затереть вторую вкладку
  resolveFirst({ ok: true, title: "01 вопрос", hash: "h1", current_part: 1, total_parts: 1, content: "СТАРОЕ" });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(inst2.state.loading, false);
  assert.equal(inst2.state.content, "Свежий ответ на второй вопрос!");
  assert.equal(storage.loadNoteRecord("02 вопрос", "h2")?.content, "Свежий ответ на второй вопрос!");
  assert.equal(storage.loadNoteRecord("01 вопрос", "h1"), null, "Late response must not overwrite cache");
});

await test("index.js: замена 3 тестовых вкладок на 80 боевых + пагинация (12 на страницу)", async () => {
  const ui = createMockUi();
  globalThis.hmUI = ui.hmUI;

  // Сначала кэшируем 3 тестовых вкладки (включая v1.0.0 позиционные файлы!)
  storage.writeText("ee_n_0.txt", "СТАРЫЙ ТЕСТ 0");
  storage.saveNoteRecord("01 Тест короткий", "старый контент", "old_h1");
  storage.saveIndex(["01 Тест короткий", "02 Тест длинный", "10 Проверка сортировки"]);

  const db80 = Array.from({ length: 80 }, (_, i) => `${String(i + 1).padStart(2, "0")} Вопрос ${i + 1}`);
  const hashes = Object.fromEntries(db80.map((t, i) => [t, `dbh_${i}`]));

  const fakeMb = {
    request: async () => ({ ok: true, version: "v80", files: db80, hashes }),
  };

  const indexDef = await loadPageDef("pages/index.js", fakeMb);
  const inst = Object.create(indexDef);
  inst.onInit();
  inst.build();
  assert.equal(storage.readText("ee_n_0.txt"), null, "Legacy file must be wiped onInit");

  inst.syncList();
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(inst.state.titles.length, 80);
  assert.equal(storage.loadNoteRecord("01 Тест короткий", ""), null);
  assert.equal(storage.loadNoteRecord(db80[0], hashes[db80[0]]), null);

  // Проверяем, что создано мало виджетов (пагинация по 12, а не все 80 кнопок сразу!)
  const activeButtons = ui.widgets.filter((w) => !w.deleted && w.type === "BUTTON");
  assert.ok(activeButtons.length <= 22, `Expected paginated buttons <=22, got ${activeButtons.length}`);

  inst.changePage(6); // последняя страница (72..79)
  assert.equal(inst.state.page, 6);
  const lastBtns = ui.widgets.filter((w) => !w.deleted && w.type === "BUTTON" && w.props.text.startsWith("80 "));
  assert.equal(lastBtns.length, 1);
});

// ---------- 4. AppSideService tests (fetch timeout + /manifest fallback to /files) ----------
await test("app-side: висящий fetch() обрывается по таймауту, а /manifest откатывается на /files", async () => {
  const realFetch = globalThis.fetch;
  const savedBle = globalThis.hmBle;
  // В app-side на телефоне нет hmBle (isDevice должно быть false!)
  delete globalThis.hmBle;
  let capturedAppSide = null;
  let messageHandler = null;
  const responses = [];

  globalThis.messaging = {
    peerSocket: {
      addListener(ev, fn) { if (ev === "message") messageHandler = fn; },
      send(ab) {
        const mbDec = new MessageBuilder({ appId: 1094821 });
        mbDec.on("response", (full) => responses.push(mbDec.buf2Json(full.payload)));
        mbDec.onMessage(Buffer.from(ab));
      },
    },
  };
  globalThis.AppSideService = (def) => { capturedAppSide = def; };
  globalThis.fetch = async (opts) => {
    if (opts.url.includes("/manifest")) {
      return { status: 404, body: JSON.stringify({ error: "Endpoint not found" }) };
    }
    if (opts.url.includes("/files")) {
      return { status: 200, body: JSON.stringify(["01 БД", "02 СУБД"]) };
    }
    // hang forever for /file/part?name=hang
    return new Promise(() => {});
  };

  const sideRaw = fs.readFileSync(path.join(WATCH_DIR, "app-side/index.js"), "utf8")
    .replace('from "../shared/message"', `from "${msgBundle}"`)
    .replace("const FETCH_TIMEOUT_MS = 8000;", "const FETCH_TIMEOUT_MS = 80;");
  const sideTmp = "/tmp/opencode/test_app_side.mjs";
  fs.writeFileSync(sideTmp, sideRaw);
  await import(`${sideTmp}?t=${Date.now()}`);
  capturedAppSide.onInit();

  const sender = new MessageBuilder({ appId: 1094821 });
  sender.isDevice = false;
  const sendReq = (id, json) => {
    sender.sendMsg = (buf) => messageHandler(buf);
    sender.sendJson({ requestId: id, json, type: MessagePayloadType.Request });
  };

  sendReq(101, { method: "LIST_FILES" });
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(responses[0], "Expected response for LIST_FILES");
  assert.equal(responses[0].ok, true);
  assert.deepEqual(responses[0].files, ["01 БД", "02 СУБД"]);

  sendReq(102, { method: "GET_PART", name: "hang", part: 1 });
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal(responses.length, 2, "Hung fetch must respond with timeout error instead of hanging");
  assert.equal(responses[1].ok, false);
  assert.match(responses[1].error, /Таймаут/i);

  globalThis.fetch = realFetch;
  globalThis.hmBle = savedBle;
});

console.log(`\nALL ${passed} WATCH TEST SUITES PASSED!`);
process.exit(0);
