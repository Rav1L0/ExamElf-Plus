import "./shared/device-polyfill";
import { MessageBuilder } from "./shared/message";

App({
  globalData: {
    messageBuilder: null,
  },

  onCreate() {
    try {
      const pkg = hmApp.packageInfo();
      const appId = pkg ? pkg.appId : 1094821;
      const mb = new MessageBuilder({ appId });
      // Защита от зависания на вечном waitingShakePromise, если телефон/side-service не ответил на handshake сразу
      mb.connect();
      this.globalData.messageBuilder = mb;
    } catch (e) {
      console.log("app onCreate error", e);
    }
  },

  onDestroy() {
    try {
      if (this.globalData.messageBuilder) {
        this.globalData.messageBuilder.disConnect();
      }
    } catch (e) {
      console.log("app onDestroy error", e);
    }
  },
});
