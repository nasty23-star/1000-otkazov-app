import test from "node:test";
import assert from "node:assert/strict";

import {
  MAX_NOTE_LENGTH,
  activityStats,
  buildCsv,
  confirmationFor,
  countCharacters,
  createRecord,
  exportFilename,
  formatMoscow,
  milestoneFor,
  nextMilestone,
  statsFor,
  validateNote,
  weeklyActivity,
} from "../docs/js/domain.js";

test("счётчик и следующая отметка считаются по границам", () => {
  assert.equal(nextMilestone(0), 10);
  assert.equal(nextMilestone(9), 10);
  assert.equal(nextMilestone(10), 20);
  assert.equal(nextMilestone(990), 1000);
  assert.equal(nextMilestone(1000), null);

  assert.deepEqual(statsFor(17), {
    total: 17,
    remaining: 983,
    nextMilestone: 20,
    complete: false,
  });
  assert.deepEqual(statsFor(1000), {
    total: 1000,
    remaining: 0,
    nextMilestone: null,
    complete: true,
  });
});

test("поздравления приходят на каждом десятом и отдельно на 1000", () => {
  assert.equal(milestoneFor(9), null);
  assert.equal(milestoneFor(11), null);

  const tenth = milestoneFor(10);
  assert.equal(tenth.kind, "step");
  assert.match(tenth.kicker, /10/);
  assert.match(tenth.text, /Первые 10/);

  const twentieth = milestoneFor(20);
  assert.equal(twentieth.kind, "step");
  assert.match(twentieth.kicker, /20/);

  const goal = milestoneFor(1000);
  assert.equal(goal.kind, "goal");
  assert.match(goal.text, /1000/);
  assert.match(goal.text, /не остановился/);
});

test("подтверждение показывает номер, остаток и праздник", () => {
  assert.deepEqual(confirmationFor(3), {
    eyebrow: "Отказ записан",
    title: "Отказ №3 записан",
    detail: "До 1000: 997.",
    milestone: null,
  });

  const tenth = confirmationFor(10);
  assert.equal(tenth.title, "Отказ №10 записан");
  assert.equal(tenth.detail, "До 1000: 990.");
  assert.equal(tenth.milestone.kind, "step");

  const goal = confirmationFor(1000);
  assert.equal(goal.title, "1000 из 1000");
  assert.equal(goal.detail, "Цель 1000 достигнута.");
  assert.equal(goal.milestone.kind, "goal");
});

test("обстоятельства проверяются без обрезки текста", () => {
  const record = createRecord(1, new Date("2026-12-30T07:05:00Z"));

  assert.equal(validateNote(record, "").ok, false);
  assert.equal(validateNote(record, " \n\t").ok, false);
  assert.equal(validateNote(record, "  текст  ").text, "  текст  ");

  const max = "я".repeat(MAX_NOTE_LENGTH);
  assert.equal(validateNote(record, max).ok, true);
  assert.equal(validateNote(record, `${max}я`).ok, false);

  const emoji = "😀".repeat(MAX_NOTE_LENGTH);
  assert.equal(validateNote(record, emoji).ok, true);
  assert.equal(validateNote(record, `${emoji}😀`).ok, false);

  const control = "\u0000".repeat(MAX_NOTE_LENGTH);
  const rejected = validateNote(record, control);
  assert.equal(rejected.ok, false);
  assert.match(rejected.message, /слишком большой/i);
});

test("количество символов считает эмодзи одной позицией", () => {
  assert.equal(countCharacters("😀"), 1);
  assert.equal(countCharacters("я😀"), 2);
});

test("московское время и имя файла не зависят от часового пояса устройства", () => {
  assert.equal(formatMoscow("2026-12-30T21:30:05Z"), "31.12.2026 00:30:05");
  assert.equal(
    exportFilename(new Date("2026-12-30T21:30:05Z")),
    "1000-otkazov-2026-12-31.csv",
  );
});

test("статистика показывает ритм по московским календарным неделям", () => {
  const now = new Date("2026-12-30T12:00:00.000Z");
  const records = [
    {
      n: 1,
      at: "2026-11-01T09:00:00.000Z",
      note: "старая запись",
    },
    {
      n: 2,
      at: "2026-12-21T09:00:00.000Z",
      note: null,
    },
    {
      n: 3,
      at: "2026-12-27T22:30:00.000Z",
      note: "уже понедельник по Москве",
    },
    {
      n: 4,
      at: "2026-12-30T09:00:00.000Z",
      note: null,
    },
  ];

  const weekly = weeklyActivity(records, now);
  assert.equal(weekly.length, 8);
  assert.deepEqual(
    weekly.map((week) => [week.label, week.count, week.isCurrent]),
    [
      ["09.11", 0, false],
      ["16.11", 0, false],
      ["23.11", 0, false],
      ["30.11", 0, false],
      ["07.12", 0, false],
      ["14.12", 0, false],
      ["21.12", 1, false],
      ["28.12", 2, true],
    ],
  );

  const stats = activityStats(records, now);
  assert.equal(stats.weeklyTotal, 3);
  assert.equal(stats.last7Days, 2);
  assert.equal(stats.withNotes, 2);
  assert.equal(stats.total, 4);
});

test("пустая статистика возвращает восемь нулевых недель", () => {
  const now = new Date("2026-12-30T12:00:00.000Z");
  const stats = activityStats([], now);

  assert.equal(stats.weekly.length, 8);
  assert.equal(stats.weeklyTotal, 0);
  assert.equal(stats.last7Days, 0);
  assert.equal(stats.withNotes, 0);
  assert.equal(stats.total, 0);
  assert.equal(stats.weekly.at(-1).isCurrent, true);
});

test("CSV сортирует записи, добавляет BOM и экранирует поля", () => {
  const records = [
    {
      n: 2,
      at: "2026-12-30T07:05:00.000Z",
      note: 'Сказали "нет"; пауза\nпотом ушёл',
    },
    {
      n: 1,
      at: "2026-12-30T21:30:05.000Z",
      note: null,
    },
  ];
  const text = buildCsv(records);

  assert.equal(text.charCodeAt(0), 0xfeff);
  assert.equal(
    text,
    "\uFEFFНомер;Когда записан (Москва);Обстоятельства\r\n" +
      '1;30.12.2026 10:05:00;"Сказали ""нет""; пауза\nпотом ушёл"\r\n' +
      "2;31.12.2026 00:30:05;\r\n",
  );
});

test("пустой CSV содержит только заголовок", () => {
  assert.equal(
    buildCsv([]),
    "\uFEFFНомер;Когда записан (Москва);Обстоятельства\r\n",
  );
});
