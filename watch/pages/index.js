import {
  applyScreenKeep,
  cleanupLegacyIndexFiles,
  loadIndex,
  loadMeta,
  loadSettings,
  removeNoteRecord,
  saveIndex,
  saveMeta,
  saveOfflineNote,
  saveSettings,
} from "../utils/storage";

const { messageBuilder } = getApp()._options.globalData;

const DEVICE_WIDTH = 192;
const PAGE_SIZE = 12;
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
    meta: { version: "", hashes: {}, count: 0 },
    page: 0,
    statusText: "",
    syncing: false,
    widgets: [],
    settings: null,
    statusWidget: null,
    destroyed: false,
  },

  onInit() {
    this.state.destroyed = false;
    this.state.syncing = false;
    this.state.statusText = "";
    this.state.widgets = [];
    this.state.statusWidget = null;
    this.state.settings = loadSettings();
    applyScreenKeep(this.state.settings.keepScreenOn);
    // Одноразовая чистка старого позиционного кэша (ee_n_0.txt ...) от v1.0.0
    cleanupLegacyIndexFiles(120);
    this.state.titles = loadIndex();
    this.state.meta = loadMeta();
    const maxPage = Math.max(0, Math.ceil(this.state.titles.length / PAGE_SIZE) - 1);
    if (this.state.settings.lastIndex >= 0 && this.state.settings.lastIndex < this.state.titles.length) {
      this.state.page = Math.min(maxPage, Math.floor(this.state.settings.lastIndex / PAGE_SIZE));
    } else {
      this.state.page = 0;
    }
  },

  build() {
    this.render();
  },

  onDestroy() {
    this.state.destroyed = true;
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
        if (this.state.destroyed) return;
        const files = Array.isArray(res.files) ? res.files : [];
        const newHashes = res.hashes && typeof res.hashes === "object" ? res.hashes : {};
        const oldTitles = this.state.titles || [];
        const oldHashes = (this.state.meta && this.state.meta.hashes) || {};
        const newSet = {};
        for (let i = 0; i < files.length; i++) {
          newSet[files[i]] = true;
        }

        // Удаляем кэш только для исчезнувших вкладок или тех, у которых изменился hash
        // (если сервер без hash — чистим весь старый кэш, чтобы не было устаревших данных).
        const hasHashes = Object.keys(newHashes).length > 0;
        for (let i = 0; i < oldTitles.length; i++) {
          const t = oldTitles[i];
          if (!newSet[t]) {
            removeNoteRecord(t);
          } else if (!hasHashes) {
            removeNoteRecord(t);
          } else if (oldHashes[t] !== newHashes[t]) {
            removeNoteRecord(t);
          }
        }
        // На всякий случай чистим позиционный кэш v1.0.0
        cleanupLegacyIndexFiles(Math.max(oldTitles.length, files.length, 100));

        this.state.titles = files;
        this.state.meta = {
          version: res.version || "",
          hashes: newHashes,
          count: files.length,
        };
        saveIndex(files);
        saveMeta(this.state.meta);

        // Валидируем сохранённую «последнюю вкладку» по названию
        if (this.state.settings.lastTitle) {
          const newIdx = files.indexOf(this.state.settings.lastTitle);
          this.state.settings.lastIndex = newIdx;
          if (newIdx < 0) this.state.settings.lastTitle = "";
          saveSettings(this.state.settings);
        }

        this.state.page = 0;
        this.state.syncing = false;
        this.state.statusText = files.length > 0 ? `Готово: ${files.length}` : "Список пуст";
        this.render();
      })
      .catch((err) => {
        if (this.state.destroyed) return;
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
        if (this.state.destroyed) return;
        this.state.syncing = false;
        const title = res.title || "Офлайн";
        saveOfflineNote(title, res.content || "");
        hmApp.gotoPage({
          url: "pages/note",
          param: JSON.stringify({
            title,
            hash: "",
            fromOffline: true,
          }),
        });
      })
      .catch((err) => {
        if (this.state.destroyed) return;
        this.state.syncing = false;
        const msg = err && err.message ? String(err.message) : "Нет связи";
        this.setStatus(`8080: ${msg}`);
      });
  },

  openNote(index) {
    const title = this.state.titles[index];
    if (!title) return;
    const expectedHash = (this.state.meta && this.state.meta.hashes && this.state.meta.hashes[title]) || "";
    this.state.settings.lastIndex = index;
    this.state.settings.lastTitle = title;
    saveSettings(this.state.settings);
    hmApp.gotoPage({
      url: "pages/note",
      param: JSON.stringify({
        title,
        hash: expectedHash,
        fromOffline: false,
      }),
    });
  },

  openSettings() {
    hmApp.gotoPage({ url: "pages/settings" });
  },

  changePage(delta) {
    const totalPages = Math.max(1, Math.ceil(this.state.titles.length / PAGE_SIZE));
    const next = Math.max(0, Math.min(totalPages - 1, this.state.page + delta));
    if (next === this.state.page) return;
    this.state.page = next;
    hmApp.setLayerY && hmApp.setLayerY(0);
    this.render();
  },

  render() {
    this.clearWidgets();
    let y = 26;

    // Заголовок
    this.addWidget(hmUI.widget.TEXT, {
      x: 0,
      y,
      w: DEVICE_WIDTH,
      h: 32,
      color: 0xffffff,
      text_size: 22,
      align_h: hmUI.align.CENTER_H,
      align_v: hmUI.align.CENTER_V,
      text: "ExamElf+",
    });
    y += 36;

    // Кнопка синхронизации списка
    this.addWidget(hmUI.widget.BUTTON, {
      x: 10,
      y,
      w: DEVICE_WIDTH - 20,
      h: 42,
      radius: 14,
      normal_color: 0x2563eb,
      press_color: 0x1d4ed8,
      text_size: 17,
      color: 0xffffff,
      text: "Обновить список",
      click_func: () => this.syncList(),
    });
    y += 48;

    // Ряд кнопок: 8080 и Настройки
    this.addWidget(hmUI.widget.BUTTON, {
      x: 10,
      y,
      w: 82,
      h: 36,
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
      h: 36,
      radius: 12,
      normal_color: 0x262626,
      press_color: 0x404040,
      text_size: 15,
      color: 0xffffff,
      text: "Настр.",
      click_func: () => this.openSettings(),
    });
    y += 42;

    // Строка статуса
    const defaultStatus = this.state.titles.length > 0
      ? `Вкладок: ${this.state.titles.length}`
      : "Нажмите «Обновить»";
    this.state.statusWidget = this.addWidget(hmUI.widget.TEXT, {
      x: 8,
      y,
      w: DEVICE_WIDTH - 16,
      h: 26,
      color: 0x9ca3af,
      text_size: 14,
      align_h: hmUI.align.CENTER_H,
      align_v: hmUI.align.CENTER_V,
      text_style: hmUI.text_style.ELLIPSIS,
      text: this.state.statusText || defaultStatus,
    });
    y += 30;

    // Последняя открытая вкладка (с проверкой, что название всё ещё в списке)
    const lastIdx = this.state.settings && this.state.settings.lastTitle
      ? this.state.titles.indexOf(this.state.settings.lastTitle)
      : -1;
    if (lastIdx >= 0) {
      const lastTitle = this.state.titles[lastIdx];
      this.addWidget(hmUI.widget.BUTTON, {
        x: 10,
        y,
        w: DEVICE_WIDTH - 20,
        h: 38,
        radius: 12,
        normal_color: 0x065f46,
        press_color: 0x047857,
        text_size: 14,
        color: 0xffffff,
        text: `▶ ${lastTitle.length > 15 ? lastTitle.slice(0, 14) + "…" : lastTitle}`,
        click_func: () => this.openNote(lastIdx),
      });
      y += 44;
    }

    // Постраничный список (12 кнопок на страницу вместо 80 сразу — намного быстрее и стабильнее!)
    const total = this.state.titles.length;
    if (total === 0) {
      this.addWidget(hmUI.widget.TEXT, {
        x: 12,
        y: y + 12,
        w: DEVICE_WIDTH - 24,
        h: 90,
        color: 0x6b7280,
        text_size: 15,
        align_h: hmUI.align.CENTER_H,
        text_style: hmUI.text_style.WRAP,
        text: "Включите сервер в ExamElf Sync+ и нажмите «Обновить список»",
      });
    } else {
      const totalPages = Math.ceil(total / PAGE_SIZE);
      if (this.state.page >= totalPages) this.state.page = totalPages - 1;
      const start = this.state.page * PAGE_SIZE;
      const end = Math.min(total, start + PAGE_SIZE);

      if (totalPages > 1) {
        this.addWidget(hmUI.widget.BUTTON, {
          x: 10,
          y,
          w: 50,
          h: 34,
          radius: 10,
          normal_color: this.state.page > 0 ? 0x374151 : 0x18181b,
          press_color: 0x4b5563,
          text_size: 16,
          color: this.state.page > 0 ? 0xffffff : 0x52525b,
          text: "‹",
          click_func: () => this.changePage(-1),
        });
        this.addWidget(hmUI.widget.TEXT, {
          x: 62,
          y,
          w: 68,
          h: 34,
          color: 0xd1d5db,
          text_size: 14,
          align_h: hmUI.align.CENTER_H,
          align_v: hmUI.align.CENTER_V,
          text: `${this.state.page + 1}/${totalPages}`,
        });
        this.addWidget(hmUI.widget.BUTTON, {
          x: 132,
          y,
          w: 50,
          h: 34,
          radius: 10,
          normal_color: this.state.page < totalPages - 1 ? 0x374151 : 0x18181b,
          press_color: 0x4b5563,
          text_size: 16,
          color: this.state.page < totalPages - 1 ? 0xffffff : 0x52525b,
          text: "›",
          click_func: () => this.changePage(1),
        });
        y += 40;
      }

      for (let i = start; i < end; i++) {
        const title = this.state.titles[i];
        const label = title.length > 25 ? title.slice(0, 24) + "…" : title;
        this.addWidget(hmUI.widget.BUTTON, {
          x: 8,
          y,
          w: DEVICE_WIDTH - 16,
          h: 46,
          radius: 12,
          normal_color: i % 2 === 0 ? 0x18181b : 0x1f2937,
          press_color: 0x374151,
          text_size: 15,
          color: 0xffffff,
          text: label,
          click_func: () => this.openNote(i),
        });
        y += 52;
      }

      if (totalPages > 1) {
        y += 4;
        this.addWidget(hmUI.widget.BUTTON, {
          x: 10,
          y,
          w: 82,
          h: 38,
          radius: 10,
          normal_color: this.state.page > 0 ? 0x374151 : 0x18181b,
          press_color: 0x4b5563,
          text_size: 15,
          color: this.state.page > 0 ? 0xffffff : 0x52525b,
          text: "‹ Назад",
          click_func: () => this.changePage(-1),
        });
        this.addWidget(hmUI.widget.BUTTON, {
          x: 100,
          y,
          w: 82,
          h: 38,
          radius: 10,
          normal_color: this.state.page < totalPages - 1 ? 0x374151 : 0x18181b,
          press_color: 0x4b5563,
          text_size: 15,
          color: this.state.page < totalPages - 1 ? 0xffffff : 0x52525b,
          text: "Далее ›",
          click_func: () => this.changePage(1),
        });
        y += 44;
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
