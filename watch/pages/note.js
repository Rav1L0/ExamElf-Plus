import {
  CONTRAST_COLORS,
  applyScreenKeep,
  loadNoteRecord,
  loadOfflineNote,
  loadSettings,
  saveNoteRecord,
} from "../utils/storage";

const { messageBuilder } = getApp()._options.globalData;

const DEVICE_WIDTH = 192;
const REQUEST_TIMEOUT_MS = 10000;

function requestPartWithRetry(name, part, retries = 2) {
  let attempt = 0;
  const run = () =>
    messageBuilder
      .request({ method: "GET_PART", name, part }, { timeout: REQUEST_TIMEOUT_MS })
      .then((res) => {
        if (!res || res.ok === false) {
          throw new Error((res && res.error) || "Ошибка загрузки части");
        }
        return res;
      })
      .catch((err) => {
        if (attempt < retries) {
          attempt++;
          return run();
        }
        throw err;
      });
  return run();
}

Page({
  state: {
    title: "",
    expectedHash: "",
    fromOffline: false,
    content: "",
    loading: false,
    errorText: "",
    progressText: "",
    settings: null,
    widgets: [],
    progressWidget: null,
    destroyed: false,
    activeLoadId: 0,
  },

  onInit(params) {
    this.state.destroyed = false;
    this.state.loading = false;
    this.state.errorText = "";
    this.state.progressText = "";
    this.state.content = "";
    this.state.widgets = [];
    this.state.progressWidget = null;
    this.state.activeLoadId = (this.state.activeLoadId || 0) + 1;
    this.state.settings = loadSettings();
    applyScreenKeep(this.state.settings.keepScreenOn);
    try {
      const parsed = JSON.parse(params || "{}");
      this.state.title = String(parsed.title || "");
      this.state.expectedHash = String(parsed.hash || "");
      this.state.fromOffline = !!parsed.fromOffline;
    } catch (e) {
      this.state.title = "";
      this.state.expectedHash = "";
      this.state.fromOffline = false;
    }
  },

  build() {
    if (this.state.fromOffline) {
      const off = loadOfflineNote();
      if (off) {
        this.state.title = off.title || this.state.title;
        this.state.content = off.content;
      } else {
        this.state.errorText = "Нет текста";
      }
      this.render();
      return;
    }

    const cached = loadNoteRecord(this.state.title, this.state.expectedHash);
    if (cached !== null) {
      this.state.content = cached.content;
      this.render();
    } else {
      this.fetchAllParts();
    }
  },

  onDestroy() {
    this.state.destroyed = true;
    this.state.activeLoadId++;
    applyScreenKeep(false);
  },

  clearWidgets() {
    for (let i = 0; i < this.state.widgets.length; i++) {
      try {
        hmUI.deleteWidget(this.state.widgets[i]);
      } catch (e) {}
    }
    this.state.widgets = [];
    this.state.progressWidget = null;
  },

  addWidget(type, props) {
    const w = hmUI.createWidget(type, props);
    this.state.widgets.push(w);
    return w;
  },

  fetchAllParts() {
    const loadId = ++this.state.activeLoadId;
    this.state.loading = true;
    this.state.errorText = "";
    this.state.progressText = "Загрузка части 1...";
    this.render();

    const parts = [];
    let resolvedHash = this.state.expectedHash;

    const loadNext = (partNum) => {
      if (this.state.destroyed || loadId !== this.state.activeLoadId) return;
      requestPartWithRetry(this.state.title, partNum, 2)
        .then((res) => {
          if (this.state.destroyed || loadId !== this.state.activeLoadId) return;
          if (res.title && res.title !== this.state.title) {
            throw new Error("Несовпадение названия вкладки");
          }
          if (res.hash) resolvedHash = String(res.hash);
          parts.push(res.content || "");
          const total = Math.max(1, Number(res.total_parts) || 1);
          if (partNum < total) {
            const txt = `Загрузка ${partNum + 1}/${total}...`;
            this.state.progressText = txt;
            if (this.state.progressWidget) {
              try {
                this.state.progressWidget.setProperty(hmUI.prop.TEXT, txt);
              } catch (e) {
                this.render();
              }
            } else {
              this.render();
            }
            loadNext(partNum + 1);
          } else {
            const full = parts.join("");
            this.state.content = full;
            this.state.expectedHash = resolvedHash;
            this.state.loading = false;
            this.state.progressText = "";
            saveNoteRecord(this.state.title, full, resolvedHash);
            this.render();
          }
        })
        .catch((err) => {
          if (this.state.destroyed || loadId !== this.state.activeLoadId) return;
          this.state.loading = false;
          this.state.progressText = "";
          this.state.errorText = err && err.message ? String(err.message) : "Нет связи";
          this.render();
        });
    };

    loadNext(1);
  },

  render() {
    this.clearWidgets();
    const { fontSize, contrastIdx } = this.state.settings;
    const textColor = CONTRAST_COLORS[contrastIdx] !== undefined ? CONTRAST_COLORS[contrastIdx] : 0xffffff;
    let y = 26;

    // Кнопка Назад + Обновить
    this.addWidget(hmUI.widget.BUTTON, {
      x: 8,
      y,
      w: 84,
      h: 36,
      radius: 12,
      normal_color: 0x262626,
      press_color: 0x404040,
      text_size: 15,
      color: 0xffffff,
      text: "← Назад",
      click_func: () => hmApp.goBack(),
    });

    if (!this.state.fromOffline) {
      this.addWidget(hmUI.widget.BUTTON, {
        x: 100,
        y,
        w: 84,
        h: 36,
        radius: 12,
        normal_color: 0x1e3a8a,
        press_color: 0x2563eb,
        text_size: 15,
        color: 0xffffff,
        text: "↻ Загр.",
        click_func: () => this.fetchAllParts(),
      });
    }
    y += 44;

    // Заголовок вкладки
    const titleLayout = hmUI.getTextLayout(this.state.title, {
      text_size: 18,
      text_width: DEVICE_WIDTH - 16,
      wrapped: 1,
    });
    const titleH = Math.max(28, titleLayout.height + 6);
    this.addWidget(hmUI.widget.TEXT, {
      x: 8,
      y,
      w: DEVICE_WIDTH - 16,
      h: titleH,
      color: 0x60a5fa,
      text_size: 18,
      text_style: hmUI.text_style.WRAP,
      text: this.state.title,
    });
    y += titleH + 8;

    if (this.state.loading) {
      this.state.progressWidget = this.addWidget(hmUI.widget.TEXT, {
        x: 10,
        y: y + 20,
        w: DEVICE_WIDTH - 20,
        h: 80,
        color: 0xe5e7eb,
        text_size: 17,
        align_h: hmUI.align.CENTER_H,
        text_style: hmUI.text_style.WRAP,
        text: this.state.progressText || "Загрузка...",
      });
      return;
    }

    if (this.state.errorText) {
      this.addWidget(hmUI.widget.TEXT, {
        x: 10,
        y,
        w: DEVICE_WIDTH - 20,
        h: 90,
        color: 0xf87171,
        text_size: 16,
        align_h: hmUI.align.CENTER_H,
        text_style: hmUI.text_style.WRAP,
        text: `Ошибка:\n${this.state.errorText}`,
      });
      y += 96;
      if (!this.state.fromOffline) {
        this.addWidget(hmUI.widget.BUTTON, {
          x: 20,
          y,
          w: DEVICE_WIDTH - 40,
          h: 42,
          radius: 12,
          normal_color: 0x2563eb,
          press_color: 0x1d4ed8,
          text_size: 16,
          color: 0xffffff,
          text: "Повторить",
          click_func: () => this.fetchAllParts(),
        });
      }
      return;
    }

    // Разбиваем длинный текст на блоки, чтобы виджет не упирался в лимит высоты/текста на Zepp OS 1.0
    const text = this.state.content || "(пусто)";
    const BLOCK_SIZE = 700;
    const blocks = [];
    let pos = 0;
    while (pos < text.length) {
      let end = Math.min(text.length, pos + BLOCK_SIZE);
      if (end < text.length) {
        const nl = text.lastIndexOf("\n", end);
        if (nl > pos + 200) end = nl + 1;
      }
      blocks.push(text.slice(pos, end));
      pos = end;
    }

    for (let i = 0; i < blocks.length; i++) {
      const chunk = blocks[i];
      const layout = hmUI.getTextLayout(chunk, {
        text_size: fontSize,
        text_width: DEVICE_WIDTH - 12,
        wrapped: 1,
      });
      const h = Math.max(28, layout.height + 10);
      this.addWidget(hmUI.widget.TEXT, {
        x: 6,
        y,
        w: DEVICE_WIDTH - 12,
        h,
        color: textColor,
        text_size: fontSize,
        text_style: hmUI.text_style.WRAP,
        text: chunk,
      });
      y += h;
    }

    // Нижний отступ
    this.addWidget(hmUI.widget.TEXT, {
      x: 0,
      y,
      w: DEVICE_WIDTH,
      h: 72,
      text: "",
    });
  },
});
