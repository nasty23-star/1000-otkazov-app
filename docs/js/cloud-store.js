import {
  GOAL,
  MAX_NOTE_LENGTH,
  MAX_RECORD_VALUE_LENGTH,
  createRecord,
  validateNote,
} from "./domain.js";

const RECORD_KEY = /^r(\d{4})$/;
const READ_BATCH_SIZE = 100;

export class CloudStoreError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "CloudStoreError";
  }
}

export class GoalReachedError extends Error {
  constructor() {
    super("Цель 1000 отказов уже достигнута.");
    this.name = "GoalReachedError";
  }
}

export class NoteValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "NoteValidationError";
  }
}

export function recordKey(number) {
  if (!Number.isInteger(number) || number < 1 || number > GOAL) {
    throw new RangeError("Некорректный номер отказа.");
  }
  return `r${String(number).padStart(4, "0")}`;
}

function numberOfRecordKey(key) {
  const match = RECORD_KEY.exec(key);
  if (!match) {
    return null;
  }
  const number = Number(match[1]);
  return number >= 1 && number <= GOAL ? number : null;
}

function parseStoredRecord(number, raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    throw new CloudStoreError(`Повреждена запись №${number}.`, { cause: error });
  }
  if (
    !value ||
    typeof value !== "object" ||
    value.n !== number ||
    typeof value.at !== "string" ||
    Number.isNaN(Date.parse(value.at)) ||
    !(value.note === null || typeof value.note === "string") ||
    (typeof value.note === "string" &&
      Array.from(value.note).length > MAX_NOTE_LENGTH) ||
    JSON.stringify(value).length > MAX_RECORD_VALUE_LENGTH
  ) {
    throw new CloudStoreError(`Повреждена запись №${number}.`);
  }
  return { n: number, at: value.at, note: value.note };
}

function valuesForKeys(keys, result) {
  let values = result;
  if (typeof values === "string") {
    try {
      values = JSON.parse(values);
    } catch (error) {
      throw new CloudStoreError("Некорректный ответ CloudStorage.", {
        cause: error,
      });
    }
  }
  if (Array.isArray(values) && values.length === keys.length) {
    return values;
  }
  if (values && typeof values === "object") {
    const mapped = keys.map((key) => values[key]);
    if (mapped.every((value) => typeof value === "string")) {
      return mapped;
    }
  }
  throw new CloudStoreError("CloudStorage вернул неполные данные.");
}

export class CloudRecordStore {
  constructor(cloudStorage, { now = () => new Date() } = {}) {
    if (
      !cloudStorage ||
      typeof cloudStorage.getKeys !== "function" ||
      typeof cloudStorage.getItems !== "function" ||
      typeof cloudStorage.setItem !== "function" ||
      typeof cloudStorage.removeItem !== "function"
    ) {
      throw new CloudStoreError("CloudStorage недоступен в этом Telegram.");
    }
    this.cloud = cloudStorage;
    this.now = now;
    this.records = [];
    this.loaded = false;
  }

  get total() {
    return this.records.length;
  }

  get snapshot() {
    return this.records.map((record) => ({ ...record }));
  }

  call(method, ...args) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const callback = (error, result) => {
        if (settled) {
          return;
        }
        settled = true;
        if (error) {
          reject(new CloudStoreError("Telegram CloudStorage вернул ошибку.", { cause: error }));
        } else {
          resolve(result);
        }
      };
      try {
        this.cloud[method](...args, callback);
      } catch (error) {
        if (!settled) {
          settled = true;
          reject(new CloudStoreError("Не удалось обратиться к CloudStorage.", { cause: error }));
        }
      }
    });
  }

  async load() {
    const keys = await this.call("getKeys");
    if (!Array.isArray(keys)) {
      throw new CloudStoreError("CloudStorage вернул некорректный список ключей.");
    }

    const recordKeys = [...new Set(keys)]
      .map((key) => ({ key, number: numberOfRecordKey(key) }))
      .filter((entry) => entry.number !== null)
      .sort((left, right) => left.number - right.number);

    const records = [];
    for (let offset = 0; offset < recordKeys.length; offset += READ_BATCH_SIZE) {
      const batch = recordKeys.slice(offset, offset + READ_BATCH_SIZE);
      const result = await this.call(
        "getItems",
        batch.map((entry) => entry.key),
      );
      const values = valuesForKeys(
        batch.map((entry) => entry.key),
        result,
      );
      batch.forEach((entry, index) => {
        const raw = values[index];
        if (typeof raw !== "string") {
          throw new CloudStoreError(`CloudStorage не вернул запись №${entry.number}.`);
        }
        records.push(parseStoredRecord(entry.number, raw));
      });
    }

    this.records = records;
    this.loaded = true;
    return this.snapshot;
  }

  async add() {
    this.assertLoaded();
    if (this.total >= GOAL) {
      throw new GoalReachedError();
    }

    const used = new Set(this.records.map((record) => record.n));
    let slot = 1;
    while (used.has(slot)) {
      slot += 1;
    }
    const record = createRecord(slot, this.now());
    const raw = JSON.stringify(record);
    if (raw.length > MAX_RECORD_VALUE_LENGTH) {
      throw new CloudStoreError("Новая запись не помещается в CloudStorage.");
    }

    await this.call("setItem", recordKey(slot), raw);
    this.records.push(record);
    this.records.sort((left, right) => left.n - right.n);
    return { ...record };
  }

  async remove(slot) {
    this.assertLoaded();
    const index = this.records.findIndex((record) => record.n === slot);
    if (index === -1) {
      throw new CloudStoreError("Запись для удаления не найдена.");
    }
    await this.call("removeItem", recordKey(slot));
    this.records.splice(index, 1);
  }

  async saveNote(number, text) {
    this.assertLoaded();
    const index = this.records.findIndex((record) => record.n === number);
    const record = this.records[index];
    if (!record) {
      throw new CloudStoreError(`Запись №${number} не найдена.`);
    }

    const validation = validateNote(record, text);
    if (!validation.ok) {
      throw new NoteValidationError(validation.message);
    }
    const updated = { ...record, note: text };
    const raw = JSON.stringify(updated);
    await this.call("setItem", recordKey(number), raw);
    this.records[index] = updated;
    return { ...updated };
  }

  assertLoaded() {
    if (!this.loaded) {
      throw new CloudStoreError("Записи ещё не загружены.");
    }
  }
}
