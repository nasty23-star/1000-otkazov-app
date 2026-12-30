import { APP_URL } from "./config.js";

const HEADER_COLOR = {
  light: "#0B3B78",
  dark: "#061B32",
};

const PAGE_COLOR = {
  light: "#EAF4FF",
  dark: "#071A2F",
};

export function isInsideTelegram(webApp) {
  return Boolean(webApp?.initData);
}

export function hasCloudStorage(webApp) {
  const storage = webApp?.CloudStorage;
  return Boolean(
    storage &&
      typeof storage.getKeys === "function" &&
      typeof storage.getItems === "function" &&
      typeof storage.setItem === "function" &&
      typeof storage.removeItem === "function",
  );
}

function applyTheme(webApp) {
  const dark = webApp?.colorScheme === "dark";
  const theme = dark ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", PAGE_COLOR[theme]);
  }

  try {
    webApp?.setHeaderColor?.(HEADER_COLOR[theme]);
    webApp?.setBackgroundColor?.(PAGE_COLOR[theme]);
  } catch {
    // Некоторые клиенты Telegram не поддерживают эти методы — тема всё равно
    // применяется через CSS.
  }
}

export function setupTelegram(webApp) {
  applyTheme(webApp);
  if (!webApp) {
    return;
  }

  try {
    webApp.ready?.();
    webApp.expand?.();
  } catch {
    // Приложение продолжит работать, даже если клиент не дал раскрыть экран.
  }

  webApp.onEvent?.("themeChanged", () => applyTheme(webApp));
}

export function openTelegramShare(webApp, text) {
  const shareUrl = new URL("https://t.me/share/url");
  shareUrl.searchParams.set("url", APP_URL);
  shareUrl.searchParams.set("text", text);
  if (typeof webApp?.openTelegramLink === "function") {
    webApp.openTelegramLink(shareUrl.toString());
  } else {
    window.open(shareUrl.toString(), "_blank", "noopener,noreferrer");
  }
}
