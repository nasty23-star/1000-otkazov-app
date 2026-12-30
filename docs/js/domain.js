export const GOAL = 1000;
export const MAX_NOTE_LENGTH = 1000;
export const MAX_RECORD_VALUE_LENGTH = 4096;

const MILESTONE_TEXTS = [
  (number) =>
    `Отметка ${number}. Ты продолжаешь пробовать — это и есть устойчивость.`,
  (number) =>
    `Это уже ${number} отказов. Каждый из них — пройденный шаг, а не оценка тебя.`,
  (number) =>
    `Отметка ${number}. Ты не остановился — и это важнее самого счёта.`,
];

const MOSCOW_FORMATTER = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function countCharacters(value) {
  return Array.from(value).length;
}

export function nextMilestone(total) {
  if (total >= GOAL) {
    return null;
  }
  return (Math.floor(total / 10) + 1) * 10;
}

export function statsFor(total) {
  return {
    total,
    remaining: Math.max(0, GOAL - total),
    nextMilestone: nextMilestone(total),
    complete: total >= GOAL,
  };
}

export function milestoneFor(number) {
  if (number === GOAL) {
    return {
      kind: "goal",
      kicker: "Цель достигнута",
      text:
        "Ты дошёл до 1000 отказов. Это не про их количество, а про то, " +
        "что ты продолжал пробовать и не остановился.",
    };
  }
  if (number % 10 !== 0) {
    return null;
  }

  let text;
  if (number === 10) {
    text =
      "Первые 10 отказов позади. Ты продолжаешь пробовать — " +
      "это и есть устойчивость.";
  } else {
    text = MILESTONE_TEXTS[(number / 10 - 1) % MILESTONE_TEXTS.length](number);
  }
  return { kind: "step", kicker: `Отметка ${number}`, text };
}

export function confirmationFor(number) {
  const milestone = milestoneFor(number);
  if (number === GOAL) {
    return {
      eyebrow: "Отказ записан",
      title: "1000 из 1000",
      detail: "Цель 1000 достигнута.",
      milestone,
    };
  }
  return {
    eyebrow: "Отказ записан",
    title: `Отказ №${number} записан`,
    detail: `До 1000: ${GOAL - number}.`,
    milestone,
  };
}

export function createRecord(number, now = new Date()) {
  return {
    n: number,
    at: now.toISOString(),
    note: null,
  };
}

export function orderedRecords(records) {
  return [...records].sort(
    (left, right) =>
      left.at.localeCompare(right.at) || left.n - right.n,
  );
}

export function validateNote(record, text) {
  if (typeof text !== "string" || text.trim() === "") {
    return {
      ok: false,
      message: "Пустой текст не сохранён. Напиши обстоятельства или выбери «Без обстоятельств».",
    };
  }
  if (countCharacters(text) > MAX_NOTE_LENGTH) {
    return {
      ok: false,
      message: `Текст длиннее ${MAX_NOTE_LENGTH} символов. Сократи его и попробуй ещё раз.`,
    };
  }
  const updated = { ...record, note: text };
  if (JSON.stringify(updated).length > MAX_RECORD_VALUE_LENGTH) {
    return {
      ok: false,
      message: "Текст слишком большой для облачного хранилища. Сократи его.",
    };
  }
  return { ok: true, text };
}

function moscowParts(date) {
  const parts = {};
  for (const part of MOSCOW_FORMATTER.formatToParts(date)) {
    if (part.type !== "literal") {
      parts[part.type] = part.value;
    }
  }
  return parts;
}

export function formatMoscow(isoString) {
  const parts = moscowParts(new Date(isoString));
  return (
    `${parts.day}.${parts.month}.${parts.year} ` +
    `${parts.hour}:${parts.minute}:${parts.second}`
  );
}

export function exportFilename(now = new Date()) {
  const { year, month, day } = moscowParts(now);
  return `1000-otkazov-${year}-${month}-${day}.csv`;
}

function mondayKey(date) {
  const { year, month, day } = moscowParts(date);
  const calendarDate = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day)),
  );
  const daysSinceMonday = (calendarDate.getUTCDay() + 6) % 7;
  calendarDate.setUTCDate(calendarDate.getUTCDate() - daysSinceMonday);
  return calendarDate.toISOString().slice(0, 10);
}

function shortDate(date) {
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${day}.${month}`;
}

export function weeklyActivity(records, now = new Date(), weeks = 8) {
  const currentMonday = mondayKey(now);
  const startKeys = [];
  for (let offset = weeks - 1; offset >= 0; offset -= 1) {
    const start = new Date(`${currentMonday}T00:00:00.000Z`);
    start.setUTCDate(start.getUTCDate() - offset * 7);
    startKeys.push(start.toISOString().slice(0, 10));
  }

  const counts = new Map(startKeys.map((key) => [key, 0]));
  for (const record of records) {
    const key = mondayKey(new Date(record.at));
    if (counts.has(key)) {
      counts.set(key, counts.get(key) + 1);
    }
  }

  return startKeys.map((key, index) => ({
    key,
    label: shortDate(new Date(`${key}T00:00:00.000Z`)),
    count: counts.get(key),
    isCurrent: index === startKeys.length - 1,
  }));
}

export function activityStats(records, now = new Date()) {
  const weekly = weeklyActivity(records, now);
  const since = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const until = now.getTime();
  const last7Days = records.filter((record) => {
    const recordedAt = new Date(record.at).getTime();
    return recordedAt >= since && recordedAt <= until;
  }).length;

  return {
    weekly,
    weeklyTotal: weekly.reduce((sum, week) => sum + week.count, 0),
    last7Days,
    withNotes: records.filter(
      (record) =>
        typeof record.note === "string" && record.note.trim() !== "",
    ).length,
    total: records.length,
  };
}

function escapeCsvValue(value) {
  const text = String(value ?? "");
  if (/[";\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

export function buildCsv(records) {
  const header = ["Номер", "Когда записан (Москва)", "Обстоятельства"];
  const rows = orderedRecords(records).map((record, index) => [
    index + 1,
    formatMoscow(record.at),
    record.note ?? "",
  ]);
  const lines = [header, ...rows].map((row) =>
    row.map(escapeCsvValue).join(";"),
  );
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
