(() => {
  const PREFIX = "tg-cloud:";
  const listeners = new Map();

  function keys() {
    const result = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(PREFIX)) {
        result.push(key.slice(PREFIX.length));
      }
    }
    return result;
  }

  const app = {
    initData: "mock-init-data",
    initDataUnsafe: { user: { id: 1, first_name: "Test" } },
    colorScheme: "light",
    ready() {},
    expand() {},
    setHeaderColor() {},
    setBackgroundColor() {},
    onEvent(name, callback) {
      if (!listeners.has(name)) {
        listeners.set(name, []);
      }
      listeners.get(name).push(callback);
    },
    openTelegramLink(url) {
      window.__openedLinks = window.__openedLinks || [];
      window.__openedLinks.push(url);
    },
    HapticFeedback: {
      impactOccurred() {},
      notificationOccurred() {},
    },
    CloudStorage: {
      getKeys(callback) {
        window.setTimeout(() => callback(null, keys()), 1);
      },
      getItems(requested, callback) {
        window.setTimeout(() => {
          const result = {};
          for (const key of requested) {
            const value = localStorage.getItem(`${PREFIX}${key}`);
            if (value !== null) {
              result[key] = value;
            }
          }
          callback(null, result);
        }, 1);
      },
      setItem(key, value, callback) {
        window.setTimeout(() => {
          if (window.__failCloudWrite) {
            window.__failCloudWrite = false;
            callback("storage is unavailable");
            return;
          }
          localStorage.setItem(`${PREFIX}${key}`, value);
          callback(null, true);
        }, 1);
      },
      removeItem(key, callback) {
        window.setTimeout(() => {
          if (window.__failCloudRemove) {
            window.__failCloudRemove = false;
            callback("storage is unavailable");
            return;
          }
          localStorage.removeItem(`${PREFIX}${key}`);
          callback(null, true);
        }, 1);
      },
    },
  };

  window.Telegram = { WebApp: app };
  window.__setColorScheme = (scheme) => {
    app.colorScheme = scheme;
    for (const listener of listeners.get("themeChanged") || []) {
      listener();
    }
  };
})();
