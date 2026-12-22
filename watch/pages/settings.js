import {
  CONTRAST_COLORS,
  CONTRAST_LABELS,
  applyScreenKeep,
  loadSettings,
  saveSettings,
} from "../utils/storage";

const DEVICE_WIDTH = 192;

Page({
  state: {
    settings: null,
    widgets: [],
  },

  onInit() {
    this.state.widgets = [];
    this.state.settings = loadSettings();
    applyScreenKeep(this.state.settings.keepScreenOn);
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
  },

  addWidget(type, props) {
    const w = hmUI.createWidget(type, props);
    this.state.widgets.push(w);
    return w;
  },

  updateAndRender(mutator) {
    mutator(this.state.settings);
    saveSettings(this.state.settings);
    applyScreenKeep(this.state.settings.keepScreenOn);
    this.render();
  },

  render() {
    this.clearWidgets();
    const s = this.state.settings;
    let y = 26;

    this.addWidget(hmUI.widget.BUTTON, {
      x: 20,
      y,
      w: DEVICE_WIDTH - 40,
      h: 36,
      radius: 12,
      normal_color: 0x262626,
      press_color: 0x404040,
      text_size: 16,
      color: 0xffffff,
      text: "← Назад",
      click_func: () => hmApp.goBack(),
    });
    y += 44;

    this.addWidget(hmUI.widget.TEXT, {
      x: 0,
      y,
      w: DEVICE_WIDTH,
      h: 30,
      color: 0xffffff,
      text_size: 20,
      align_h: hmUI.align.CENTER_H,
      text: "Настройки",
    });
    y += 38;

    // Не гасить экран
    this.addWidget(hmUI.widget.TEXT, {
      x: 8,
      y,
      w: DEVICE_WIDTH - 16,
      h: 24,
      color: 0x9ca3af,
      text_size: 14,
      align_h: hmUI.align.CENTER_H,
      text: "Не гасить экран",
    });
    y += 26;

    this.addWidget(hmUI.widget.BUTTON, {
      x: 10,
      y,
      w: DEVICE_WIDTH - 20,
      h: 44,
      radius: 12,
      normal_color: s.keepScreenOn ? 0x059669 : 0x374151,
      press_color: s.keepScreenOn ? 0x047857 : 0x4b5563,
      text_size: 17,
      color: 0xffffff,
      text: s.keepScreenOn ? "ВКЛ (10 мин)" : "ВЫКЛ (как в системе)",
      click_func: () => this.updateAndRender((cfg) => { cfg.keepScreenOn = !cfg.keepScreenOn; }),
    });
    y += 56;

    // Размер шрифта
    this.addWidget(hmUI.widget.TEXT, {
      x: 8,
      y,
      w: DEVICE_WIDTH - 16,
      h: 24,
      color: 0x9ca3af,
      text_size: 14,
      align_h: hmUI.align.CENTER_H,
      text: `Шрифт: ${s.fontSize} px`,
    });
    y += 28;

    this.addWidget(hmUI.widget.BUTTON, {
      x: 14,
      y,
      w: 76,
      h: 42,
      radius: 12,
      normal_color: 0x262626,
      press_color: 0x404040,
      text_size: 22,
      color: 0xffffff,
      text: "−",
      click_func: () => this.updateAndRender((cfg) => {
        cfg.fontSize = Math.max(12, cfg.fontSize - 2);
      }),
    });

    this.addWidget(hmUI.widget.BUTTON, {
      x: 102,
      y,
      w: 76,
      h: 42,
      radius: 12,
      normal_color: 0x262626,
      press_color: 0x404040,
      text_size: 22,
      color: 0xffffff,
      text: "+",
      click_func: () => this.updateAndRender((cfg) => {
        cfg.fontSize = Math.min(30, cfg.fontSize + 2);
      }),
    });
    y += 56;

    // Контраст / цвет
    this.addWidget(hmUI.widget.TEXT, {
      x: 8,
      y,
      w: DEVICE_WIDTH - 16,
      h: 24,
      color: 0x9ca3af,
      text_size: 14,
      align_h: hmUI.align.CENTER_H,
      text: "Цвет текста",
    });
    y += 26;

    this.addWidget(hmUI.widget.BUTTON, {
      x: 10,
      y,
      w: DEVICE_WIDTH - 20,
      h: 44,
      radius: 12,
      normal_color: 0x1f2937,
      press_color: 0x374151,
      text_size: 16,
      color: CONTRAST_COLORS[s.contrastIdx] !== undefined ? CONTRAST_COLORS[s.contrastIdx] : 0xffffff,
      text: CONTRAST_LABELS[s.contrastIdx] || "Белый",
      click_func: () => this.updateAndRender((cfg) => {
        cfg.contrastIdx = (cfg.contrastIdx + 1) % CONTRAST_COLORS.length;
      }),
    });
    y += 56;

    // Пример текста
    this.addWidget(hmUI.widget.TEXT, {
      x: 10,
      y,
      w: DEVICE_WIDTH - 20,
      h: 90,
      color: CONTRAST_COLORS[s.contrastIdx] !== undefined ? CONTRAST_COLORS[s.contrastIdx] : 0xffffff,
      text_size: s.fontSize,
      align_h: hmUI.align.CENTER_H,
      text_style: hmUI.text_style.WRAP,
      text: "Пример текста: АБВ абв 123",
    });
    y += 100;

    this.addWidget(hmUI.widget.TEXT, {
      x: 0,
      y,
      w: DEVICE_WIDTH,
      h: 48,
      text: "",
    });
  },
});
