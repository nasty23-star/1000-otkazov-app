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

export function shareText(total) {
  if (total >= GOAL) {
    return `Мой путь к 1000 отказов: ${GOAL} из 1000 — цель достигнута.`;
  }
  return `Мой путь к 1000 отказов: ${total} из 1000.`;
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
