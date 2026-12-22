import { MessageBuilder } from "../shared/message";

const BASE_ONLINE = "http://127.0.0.1:8081";
const BASE_OFFLINE = "http://127.0.0.1:8080";
const MAX_RETRIES = 2;
const FETCH_TIMEOUT_MS = 8000;

const messageBuilder = new MessageBuilder();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fetchWithTimeout(options, timeoutMs = FETCH_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timerId = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`Таймаут HTTP (${timeoutMs} мс)`));
    }, timeoutMs);

    Promise.resolve()
      .then(() => fetch(options))
      .then((res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timerId);
        resolve(res);
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timerId);
        reject(err);
      });
  });
}

async function fetchJsonWithRetry(url, retries = MAX_RETRIES, timeoutMs = FETCH_TIMEOUT_MS) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchWithTimeout(
        {
          url,
          method: "GET",
          headers: {
            "Cache-Control": "no-cache",
          },
        },
        timeoutMs
      );
      if (res && res.status !== undefined && res.status >= 400) {
        const err = new Error(`HTTP ${res.status}`);
        // 404/400 ретраить бессмысленно
        if (res.status >= 400 && res.status < 500) {
          err.noRetry = true;
        }
        throw err;
      }
      const body = typeof res.body === "string" ? JSON.parse(res.body) : res.body;
      if (body && body.error) {
        const err = new Error(body.error);
        err.noRetry = true;
        throw err;
      }
      return body;
    } catch (err) {
      lastErr = err;
      if (err && err.noRetry) break;
      if (attempt < retries) {
        await sleep(250 * (attempt + 1));
      }
    }
  }
  throw lastErr || new Error("Network error");
}

function buildUrl(path, query) {
  const keys = Object.keys(query || {});
  if (!keys.length) return `${BASE_ONLINE}${path}`;
  const qs = keys
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(query[k]))}`)
    .join("&");
  return `${BASE_ONLINE}${path}?${qs}`;
}

async function handleRequest(ctx) {
  let req;
  try {
    req = messageBuilder.buf2Json(ctx.request.payload);
  } catch (e) {
    ctx.response({ data: { ok: false, error: "Bad request payload" } });
    return;
  }

  try {
    if (req.method === "LIST_FILES") {
      // Сначала пробуем новый /manifest (ExamElf Sync+ v1.1+),
      // если старый сервер (ExamElf Sync 1.0 или Sync+ 1.0) — откатываемся на /files.
      try {
        const manifest = await fetchJsonWithRetry(`${BASE_ONLINE}/manifest`, 0, 5000);
        if (manifest && Array.isArray(manifest.files)) {
          const files = [];
          const hashes = {};
          for (let i = 0; i < manifest.files.length; i++) {
            const item = manifest.files[i];
            if (item && typeof item.title === "string") {
              files.push(item.title);
              if (item.hash) hashes[item.title] = String(item.hash);
            }
          }
          ctx.response({
            data: {
              ok: true,
              version: manifest.version || "",
              files,
              hashes,
            },
          });
          return;
        }
      } catch (e) {
        // Fallback на /files для старых серверов
      }

      const files = await fetchJsonWithRetry(`${BASE_ONLINE}/files`);
      if (!Array.isArray(files)) {
        throw new Error("Сервер вернул не список");
      }
      ctx.response({
        data: {
          ok: true,
          version: "",
          files,
          hashes: {},
        },
      });
      return;
    }

    if (req.method === "GET_PART") {
      const name = req.name;
      const part = req.part || 1;
      const url = buildUrl("/file/part", { name, part });
      const data = await fetchJsonWithRetry(url);
      if (data && data.title && name && data.title !== name) {
        throw new Error("Несовпадение названия от сервера");
      }
      ctx.response({
        data: {
          ok: true,
          title: data.title || name,
          hash: data.hash || "",
          current_part: data.current_part || part,
          total_parts: data.total_parts || 1,
          content: typeof data.content === "string" ? data.content : "",
        },
      });
      return;
    }

    if (req.method === "GET_OFFLINE") {
      const data = await fetchJsonWithRetry(BASE_OFFLINE);
      ctx.response({
        data: {
          ok: true,
          title: data.title || "Без названия",
          content: typeof data.content === "string" ? data.content : "",
        },
      });
      return;
    }

    ctx.response({ data: { ok: false, error: "Unknown method" } });
  } catch (err) {
    const msg = err && err.message ? String(err.message) : "Нет связи с сервером";
    ctx.response({ data: { ok: false, error: msg } });
  }
}

AppSideService({
  onInit() {
    messageBuilder.listen(() => {});
    messageBuilder.on("request", (ctx) => handleRequest(ctx));
  },

  onRun() {},

  onDestroy() {},
});
