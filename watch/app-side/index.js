import { MessageBuilder } from "../shared/message";

const BASE_ONLINE = "http://127.0.0.1:8081";
const BASE_OFFLINE = "http://127.0.0.1:8080";
const MAX_RETRIES = 2;

const messageBuilder = new MessageBuilder();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithRetry(url, retries = MAX_RETRIES) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch({
        url,
        method: "GET",
      });
      if (res.status !== undefined && res.status >= 400) {
        throw new Error(`HTTP ${res.status}`);
      }
      const body = typeof res.body === "string" ? JSON.parse(res.body) : res.body;
      if (body && body.error) {
        throw new Error(body.error);
      }
      return body;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await sleep(300 * (attempt + 1));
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
      const files = await fetchJsonWithRetry(`${BASE_ONLINE}/files`);
      if (!Array.isArray(files)) {
        throw new Error("Сервер вернул не список");
      }
      ctx.response({ data: { ok: true, files } });
      return;
    }

    if (req.method === "GET_PART") {
      const name = req.name;
      const part = req.part || 1;
      const url = buildUrl("/file/part", { name, part });
      const data = await fetchJsonWithRetry(url);
      ctx.response({
        data: {
          ok: true,
          title: data.title || name,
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
