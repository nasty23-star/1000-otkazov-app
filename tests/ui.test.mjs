import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

const ROOT = fileURLToPath(new URL("../docs", import.meta.url));
const MOCK_SCRIPT = fileURLToPath(new URL("./mock-telegram.js", import.meta.url));
const APP_URL = "https://nasty23-star.github.io/1000-otkazov-app/";

const MIME = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

let browser;
let server;
let baseUrl;

before(async () => {
  server = createServer(async (request, response) => {
    try {
      const pathname = new URL(request.url, "http://127.0.0.1").pathname;
      const relative = pathname === "/" ? "index.html" : pathname.slice(1);
      const filePath = path.resolve(ROOT, decodeURIComponent(relative));
      if (filePath !== ROOT && !filePath.startsWith(`${ROOT}${path.sep}`)) {
        response.writeHead(403).end();
        return;
      }
      const body = await readFile(filePath);
      response.writeHead(200, {
        "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream",
      });
      response.end(body);
    } catch {
      response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      response.end("Not found");
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch({
    channel: process.env.PW_CHANNEL || "chrome",
    headless: true,
  });
});

after(async () => {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
});

async function openPage({ telegram = true } = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    locale: "ru-RU",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await context.route("https://telegram.org/js/telegram-web-app.js", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: "",
    }),
  );
  if (telegram) {
    await context.addInitScript({ path: MOCK_SCRIPT });
  }
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
  if (telegram) {
    await page.waitForSelector("#app:not([hidden])");
  }
  return { context, page };
}

async function waitOpen(page, id) {
  await page.waitForFunction(
    (dialogId) => document.getElementById(dialogId)?.open === true,
    id,
  );
}

async function waitClosed(page, id) {
  await page.waitForFunction(
    (dialogId) => document.getElementById(dialogId)?.open === false,
    id,
  );
}

async function skipAfterDialog(page) {
  await page.locator("#note-skip").click();
  await waitClosed(page, "after-dialog");
}

async function seedRecords(page, count, note = null) {
  await page.evaluate(
    ({ count: recordCount, savedNote }) => {
      localStorage.clear();
      const at = "2026-12-30T07:05:00.000Z";
      for (let number = 1; number <= recordCount; number += 1) {
        const key = `r${String(number).padStart(4, "0")}`;
        const record = {
          n: number,
          at,
          note: number === recordCount ? savedNote : null,
        };
        localStorage.setItem(`tg-cloud:${key}`, JSON.stringify(record));
      }
    },
    { count, savedNote: note },
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#app:not([hidden])");
}

test("отказ, обстоятельства, перезапуск и статистика", async () => {
  const { context, page } = await openPage();
  try {
    assert.equal(await page.locator("#total").textContent(), "0");
    assert.equal(await page.locator("#remaining").textContent(), "До цели: 1000");
    assert.equal(
      await page.locator("#next-milestone").textContent(),
      "Следующая отметка: 10",
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.theme),
      "light",
    );

    await page.locator("#add-button").click();
    await waitOpen(page, "after-dialog");

    assert.equal(await page.locator("#total").textContent(), "1");
    assert.equal(
      await page.locator("#after-title").textContent(),
      "Отказ №1 записан",
    );
    assert.equal(await page.locator("#after-detail").textContent(), "До 1000: 999.");
    assert.equal(await page.locator("#celebration").isHidden(), true);

    const note = 'Сказали "нет"; пауза\nпотом ушёл';
    await page.locator("#note-input").fill(note);
    assert.equal(await page.locator("#note-count").textContent(), "31 / 1000");
    await page.locator("#note-save").click();
    await waitClosed(page, "after-dialog");
    await page.waitForSelector("#toast.is-visible");

    const saved = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("tg-cloud:r0001")),
    );
    assert.equal(saved.n, 1);
    assert.equal(saved.note, note);
    assert.equal(await page.locator("#total").textContent(), "1");

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#app:not([hidden])");
    assert.equal(await page.locator("#total").textContent(), "1");

    await page.locator("#stats-button").click();
    await waitOpen(page, "stats-dialog");
    assert.equal(await page.locator("#stat-total").textContent(), "1");
    assert.equal(await page.locator("#stat-remaining").textContent(), "999");
    assert.equal(await page.locator("#stat-next").textContent(), "10");
    await page.locator("#stats-dialog [data-close]").click();
    await waitClosed(page, "stats-dialog");

    await page.evaluate(() => window.__setColorScheme("dark"));
    assert.equal(
      await page.evaluate(() => document.documentElement.dataset.theme),
      "dark",
    );
    const accent = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(),
    );
    assert.equal(accent, "#6fbcff");
  } finally {
    await context.close();
  }
});

test("CSV скачивается, а «Поделиться» открывает пересылку", async () => {
  const { context, page } = await openPage();
  try {
    const note = 'Сказали "нет"; пауза\nпотом ушёл';
    await seedRecords(page, 1, note);

    await page.locator("#csv-button").click();
    await waitOpen(page, "csv-dialog");
    assert.equal(await page.locator("#csv-summary").textContent(), "В файле 1 запись.");

    const downloading = page.waitForEvent("download");
    await page.locator("#download-csv").click();
    const download = await downloading;
    assert.match(download.suggestedFilename(), /^1000-otkazov-\d{4}-\d{2}-\d{2}\.csv$/);
    const data = await readFile(await download.path());
    assert.deepEqual([...data.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    const text = data.toString("utf8");
    const normalized = text.replaceAll("\r\n", "\n");
    assert.match(normalized, /Номер;Когда записан \(Москва\);Обстоятельства/);
    assert.match(normalized, /1;30\.12\.2026 10:05:00;/);
    assert.ok(normalized.includes('"Сказали ""нет""; пауза\nпотом ушёл"'));

    await page.locator("#copy-csv").click();
    await page.waitForFunction(() =>
      document.querySelector("#csv-feedback").textContent.includes("скопирован"),
    );
    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(clipboard.replaceAll("\r\n", "\n"), normalized);

    await page.locator("#csv-dialog [data-close]").click();
    await waitClosed(page, "csv-dialog");
    await page.locator("#share-button").click();
    const opened = await page.evaluate(() => window.__openedLinks.at(-1));
    const shared = new URL(opened);
    assert.equal(shared.hostname, "t.me");
    assert.equal(shared.searchParams.get("url"), APP_URL);
    assert.equal(shared.searchParams.get("text"), "Мой путь к 1000 отказов: 1 из 1000.");
  } finally {
    await context.close();
  }
});

test("ошибочно добавленный отказ можно отменить сразу", async () => {
  const { context, page } = await openPage();
  try {
    await page.locator("#add-button").click();
    await waitOpen(page, "after-dialog");
    assert.equal(await page.locator("#total").textContent(), "1");

    await page.locator("#undo-add").click();
    await waitClosed(page, "after-dialog");
    await page.waitForSelector("#toast.is-visible");

    assert.equal(await page.locator("#total").textContent(), "0");
    assert.equal(
      await page.evaluate(() => localStorage.getItem("tg-cloud:r0001")),
      null,
    );
    assert.match(await page.locator("#toast").textContent(), /Добавление отменено/);

    await page.locator("#add-button").click();
    await waitOpen(page, "after-dialog");
    assert.equal(
      await page.locator("#after-title").textContent(),
      "Отказ №1 записан",
    );
  } finally {
    await context.close();
  }
});

test("отказ, ставший положительным, убирается из журнала", async () => {
  const { context, page } = await openPage();
  try {
    await seedRecords(page, 3);
    await page.locator("#journal-button").click();
    await waitOpen(page, "journal-dialog");
    assert.equal(await page.locator(".journal-item").count(), 3);
    assert.match(
      await page.locator("#journal-summary").textContent(),
      /3 записи/,
    );

    await page.locator('button[data-remove-slot="2"]').click();
    await waitOpen(page, "remove-dialog");
    assert.match(
      await page.locator("#remove-detail").textContent(),
      /Запись №2/,
    );
    await page.locator("#confirm-remove").click();
    await waitClosed(page, "remove-dialog");
    await waitClosed(page, "journal-dialog");

    assert.equal(await page.locator("#total").textContent(), "2");
    assert.equal(
      await page.evaluate(() => localStorage.getItem("tg-cloud:r0002")),
      null,
    );

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector("#app:not([hidden])");
    assert.equal(await page.locator("#total").textContent(), "2");

    await page.locator("#add-button").click();
    await waitOpen(page, "after-dialog");
    assert.equal(
      await page.locator("#after-title").textContent(),
      "Отказ №3 записан",
    );
    assert.equal(await page.locator("#total").textContent(), "3");
    await skipAfterDialog(page);
    assert.notEqual(
      await page.evaluate(() => localStorage.getItem("tg-cloud:r0002")),
      null,
    );
  } finally {
    await context.close();
  }
});

test("десятый отказ показывает поздравление", async () => {
  const { context, page } = await openPage();
  try {
    await seedRecords(page, 9);
    assert.equal(await page.locator("#total").textContent(), "9");

    await page.locator("#add-button").click();
    await waitOpen(page, "after-dialog");
    assert.equal(await page.locator("#celebration").isVisible(), true);
    assert.match(
      await page.locator("#celebration-text").textContent(),
      /Первые 10 отказов позади/,
    );
    assert.match(await page.locator("#celebration-kicker").textContent(), /10/);
    await skipAfterDialog(page);

    assert.equal(await page.locator("#total").textContent(), "10");
    assert.equal(await page.locator("#status-label").textContent(), "В пути");
  } finally {
    await context.close();
  }
});

test("на 1000 запись блокируется и показывается финиш", async () => {
  const { context, page } = await openPage();
  try {
    await seedRecords(page, 999);
    assert.equal(await page.locator("#total").textContent(), "999");

    await page.locator("#add-button").click();
    await waitOpen(page, "after-dialog");
    assert.equal(await page.locator("#after-title").textContent(), "1000 из 1000");
    assert.match(await page.locator("#celebration").getAttribute("class"), /goal/);
    assert.match(
      await page.locator("#celebration-text").textContent(),
      /не остановился/,
    );
    await skipAfterDialog(page);

    assert.equal(await page.locator("#total").textContent(), "1000");
    assert.equal(await page.locator("#add-button").isDisabled(), true);
    assert.equal(await page.locator("#add-label").textContent(), "Цель достигнута");
    assert.equal(await page.locator("#status-label").textContent(), "Цель достигнута");
    assert.equal(
      await page.locator("#progress").getAttribute("aria-valuenow"),
      "1000",
    );
  } finally {
    await context.close();
  }
});

test("ошибка CloudStorage не увеличивает счётчик", async () => {
  const { context, page } = await openPage();
  try {
    await page.evaluate(() => {
      window.__failCloudWrite = true;
    });
    await page.locator("#add-button").click();
    await page.waitForSelector("#toast.is-visible");

    assert.match(await page.locator("#toast").textContent(), /Не удалось сохранить/);
    assert.equal(await page.locator("#total").textContent(), "0");
    assert.equal(await page.locator("#add-button").isEnabled(), true);
    assert.equal(
      await page.evaluate(() => document.querySelector("#after-dialog").open),
      false,
    );
  } finally {
    await context.close();
  }
});

test("вне Telegram показывается понятная заглушка", async () => {
  const { context, page } = await openPage({ telegram: false });
  try {
    assert.equal(await page.locator("#boot-title").textContent(), "Открой через Telegram");
    assert.equal(await page.locator("#app").isHidden(), true);
  } finally {
    await context.close();
  }
});
