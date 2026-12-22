import {
  applyScreenKeep,
  loadIndex,
  loadSettings,
  removeNoteContent,
  saveIndex,
  saveNoteContent,
  saveSettings,
} from "../utils/storage";

const { messageBuilder } = getApp()._options.globalData;

const DEVICE_WIDTH = 192;
const REQUEST_TIMEOUT_MS = 10000;

function requestWithRetry(payload, retries = 2) {
  let attempt = 0;
  const run = () =>
    messageBuilder
      .request(payload, { timeout: REQUEST_TIMEOUT_MS })
      .then((res) => {
        if (!res || res.ok === false) {
          throw new Error((res && res.error) || "Ошибка ответа");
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
    titles: [],
    statusText: "",
    syncing: false,
    widgets: [],
    settings: null,
    statusWidget: null,
  },

  onInit() {
    this.state.settings = loadSettings();
    applyScreenKeep(this.state.settings.keepScreenOn);
    this.state.titles = loadIndex();
  },

  build() {
    this.render();
  },

  onDestroy() {
    applyScreenKeep(false);
  },

  clearWidgets() {
    for (let i = 0; i < this.state.widgets.length; i++) {
      try {
        hmUI.deleteWidget(this.state.widgets[i]);
      } catch (e) {}
    }
    this.state.widgets = [];
    this.state.statusWidget = null;
  },

  addWidget(type, props) {
    const w = hmUI.createWidget(type, props);
    this.state.widgets.push(w);
    return w;
  },

  setStatus(text) {
    this.state.statusText = text;
    if (this.state.statusWidget) {
      try {
        this.state.statusWidget.setProperty(hmUI.prop.TEXT, text);
      } catch (e) {}
    }
  },

  syncList() {
    if (this.state.syncing) return;
    this.state.syncing = true;
    this.setStatus("Загрузка списка...");

    requestWithRetry({ method: "LIST_FILES" }, 2)
      .then((res) => {
        const oldCount = this.state.titles.length;
        const files = Array.isArray(res.files) ? res.files : [];
        // Если список изменился — очищаем старый кэш текстов, чтобы не показывать устаревшие данные
        for (let i = 0; i < oldCount; i++) {
          removeNoteContent(i);
        }
        this.state.titles = files;
        saveIndex(files);
        this.state.syncing = false;
        this.state.statusText = files.length > 0 ? `Готово: ${files.length}` : "Список пуст";
        this.render();
      })
      .catch((err) => {
        this.state.syncing = false;
        const msg = err && err.message ? String(err.message) : "Нет связи";
        this.setStatus(`Ошибка: ${msg}`);
      });
  },

  openOfflineNote() {
    if (this.state.syncing) return;
    this.state.syncing = true;
    this.setStatus("Приём (8080)...");

    requestWithRetry({ method: "GET_OFFLINE" }, 2)
      .then((res) => {
        this.state.syncing = false;
        saveNoteContent("offline", res.content || "");
        hmApp.gotoPage({
          url: "pages/note",
          param: JSON.stringify({
            index: "offline",
            title: res.title || "Офлайн",
            fromOffline: true,
          }),
        });
      })
      .catch((err) => {
        this.state.syncing = false;
        const msg = err && err.message ? String(err.message) : "Нет связи";
        this.setStatus(`8080: ${msg}`);
      });
  },

  openNote(index) {
    const title = this.state.titles[index];
    if (!title) return;
    this.state.settings.lastIndex = index;
    this.state.settings.lastTitle = title;
    saveSettings(this.state.settings);
    hmApp.gotoPage({
      url: "pages/note",
      param: JSON.stringify({ index, title, fromOffline: false }),
    });
  },

  openSettings() {
    hmApp.gotoPage({ url: "pages/settings" });
  },

  render() {
    this.clearWidgets();
    let y = 26;

    // Заголовок
    this.addWidget(hmUI.widget.TEXT, {
      x: 0,
      y,
      w: DEVICE_WIDTH,
      h: 34,
      color: 0xffffff,
      text_size: 24,
      align_h: hmUI.align.CENTER_H,
      align_v: hmUI.align.CENTER_V,
      text: "ExamElf+",
    });
    y += 38;

    // Кнопка синхронизации списка
    this.addWidget(hmUI.widget.BUTTON, {
      x: 10,
      y,
      w: DEVICE_WIDTH - 20,
      h: 44,
      radius: 14,
      normal_color: 0x2563eb,
      press_color: 0x1d4ed8,
      text_size: 18,
      color: 0xffffff,
      text: "Обновить список",
      click_func: () => this.syncList(),
    });
    y += 50;

    // Ряд кнопок: 8080 и Настройки
    this.addWidget(hmUI.widget.BUTTON, {
      x: 10,
      y,
      w: 82,
      h: 38,
      radius: 12,
      normal_color: 0x262626,
      press_color: 0x404040,
      text_size: 15,
      color: 0xffffff,
      text: "8080",
      click_func: () => this.openOfflineNote(),
    });

    this.addWidget(hmUI.widget.BUTTON, {
      x: 100,
      y,
      w: 82,
      h: 38,
      radius: 12,
      normal_color: 0x262626,
      press_color: 0x404040,
      text_size: 15,
      color: 0xffffff,
      text: "Настр.",
      click_func: () => this.openSettings(),
    });
    y += 44;

    // Строка статуса
    const defaultStatus = this.state.titles.length > 0
      ? `Вкладок: ${this.state.titles.length}`
      : "Нажмите «Обновить»";
    this.state.statusWidget = this.addWidget(hmUI.widget.TEXT, {
      x: 8,
      y,
      w: DEVICE_WIDTH - 16,
      h: 28,
      color: 0x9ca3af,
      text_size: 14,
      align_h: hmUI.align.CENTER_H,
      align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.ELLIPSIS,
      text: this.state.statusText || defaultStatus,
    });
    y += 32;

    // Последняя открытая вкладка
    if (
      this.state.settings &&
      this.state.settings.lastIndex >= 0 &&
      this.state.settings.lastIndex < this.state.titles.length
    ) {
      const idx = this.state.settings.lastIndex;
      const lastTitle = this.state.titles[idx];
      this.addWidget(hmUI.widget.BUTTON, {
        x: 10,
        y,
        w: DEVICE_WIDTH - 20,
        h: 40,
        radius: 12,
        normal_color: 0x065f46,
        press_color: 0x047857,
        text_size: 14,
        color: 0xffffff,
        text: `▶ ${lastTitle.length > 14 ? lastTitle.slice(0, 14) + "…" : lastTitle}`,
        click_func: () => this.openNote(idx),
      });
      y += 48;
    }

    // Список вкладок (кнопки, надёжнее SCROLL_LIST на длинных/русских названиях в Zepp OS 1.0)
    if (this.state.titles.length === 0) {
      this.addWidget(hmUI.widget.TEXT, {
        x: 12,
        y: y + 12,
        w: DEVICE_WIDTH - 24,
        h: 90,
        color: 0x6b7280,
        text_size: 15,
        align_h: hmUI.align.CENTER_H,
        text_style: hmUI.text_style.WRAP,
        text: "Включите сервер в ExamElf Sync+ на телефоне и нажмите «Обновить список»",
      });
    } else {
      for (let i = 0; i < this.state.titles.length; i++) {
        const title = this.state.titles[i];
        const label = title.length > 26 ? title.slice(0, 25) + "…" : title;
        this.addWidget(hmUI.widget.BUTTON, {
          x: 8,
          y,
          w: DEVICE_WIDTH - 16,
          h: 50,
          radius: 12,
          normal_color: i % 2 === 0 ? 0x18181b : 0x1f2937,
          press_color: 0x374151,
          text_size: 16,
          color: 0xffffff,
          text: label,
          click_func: () => this.openNote(i),
        });
        y += 56;
      }
    }

    // Нижний отступ для скролла
    this.addWidget(hmUI.widget.TEXT, {
      x: 0,
      y,
      w: DEVICE_WIDTH,
      h: 48,
      text: "",
    });
  },
});
