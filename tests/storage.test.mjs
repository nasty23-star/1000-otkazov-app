import test from "node:test";
import assert from "node:assert/strict";

import {
  CloudRecordStore,
  CloudStoreError,
  GoalReachedError,
  NoteValidationError,
  recordKey,
} from "../docs/js/cloud-store.js";

const NOW = new Date("2026-12-30T07:05:00Z");

class FakeCloudStorage {
  constructor({ asObject = false } = {}) {
    this.data = new Map();
    this.asObject = asObject;
    this.calls = [];
    this.failNextSet = false;
    this.failNextRemove = false;
    this.omitKeys = new Set();
  }

  getKeys(callback) {
    this.calls.push(["getKeys"]);
    queueMicrotask(() => callback(null, [...this.data.keys()]));
  }

  getItems(keys, callback) {
    this.calls.push(["getItems", keys]);
    queueMicrotask(() => {
      const present = keys.filter((key) => !this.omitKeys.has(key));
      if (this.asObject) {
        callback(null, Object.fromEntries(present.map((key) => [key, this.data.get(key)])));
      } else {
        callback(null, present.map((key) => this.data.get(key)));
      }
    });
  }

  setItem(key, value, callback) {
    this.calls.push(["setItem", key]);
    queueMicrotask(() => {
      if (this.failNextSet) {
        this.failNextSet = false;
        callback("storage is unavailable");
        return;
      }
      this.data.set(key, value);
      callback(null, true);
    });
  }

  removeItem(key, callback) {
    this.calls.push(["removeItem", key]);
    queueMicrotask(() => {
      if (this.failNextRemove) {
        this.failNextRemove = false;
        callback("storage is unavailable");
        return;
      }
      this.data.delete(key);
      callback(null, true);
    });
  }
}

function seed(fake, count) {
  for (let number = 1; number <= count; number += 1) {
    fake.data.set(
      recordKey(number),
      JSON.stringify({ n: number, at: NOW.toISOString(), note: null }),
    );
  }
}

function makeStore(fake) {
  return new CloudRecordStore(fake, { now: () => NOW });
}

test("ключи отказов имеют фиксированный формат", () => {
  assert.equal(recordKey(1), "r0001");
  assert.equal(recordKey(1000), "r1000");
  assert.throws(() => recordKey(0), RangeError);
  assert.throws(() => recordKey(1001), RangeError);
});

test("пустое хранилище загружается без записей", async () => {
  const fake = new FakeCloudStorage();
  const store = makeStore(fake);

  assert.deepEqual(await store.load(), []);
  assert.equal(store.total, 0);
});

test("добавление сохраняет запись и переживает повторное открытие", async () => {
  const fake = new FakeCloudStorage();
  const first = makeStore(fake);
  await first.load();

  const record = await first.add();
  await first.saveNote(record.n, "Попросил скидку — получил отказ.");

  assert.equal(record.n, 1);
  assert.equal(first.total, 1);
  assert.equal(fake.calls.filter(([name]) => name === "setItem").length, 2);

  const reopened = makeStore(fake);
  assert.deepEqual(await reopened.load(), [
    {
      n: 1,
      at: NOW.toISOString(),
      note: "Попросил скидку — получил отказ.",
    },
  ]);
});

test("getItems в форме объекта тоже поддерживается", async () => {
  const fake = new FakeCloudStorage({ asObject: true });
  seed(fake, 3);
  const store = makeStore(fake);

  assert.equal((await store.load()).length, 3);
  assert.equal(store.total, 3);
});

test("чтение идёт пакетами и не теряет записи", async () => {
  const fake = new FakeCloudStorage();
  seed(fake, 205);
  const store = makeStore(fake);

  assert.equal((await store.load()).length, 205);
  const reads = fake.calls.filter(([name]) => name === "getItems");
  assert.equal(reads.length, 3);
  assert.deepEqual(reads.map(([, keys]) => keys.length), [100, 100, 5]);
});

test("обстоятельства не меняют счётчик и остаются у своей записи", async () => {
  const fake = new FakeCloudStorage();
  const store = makeStore(fake);
  await store.load();
  await store.add();
  await store.add();

  await store.saveNote(1, 'Сказали "нет"; пауза\nпотом ушёл');

  assert.equal(store.total, 2);
  assert.equal(store.snapshot[0].note, 'Сказали "нет"; пауза\nпотом ушёл');
  assert.equal(store.snapshot[1].note, null);
});

test("ошибка CloudStorage не увеличивает счётчик", async () => {
  const fake = new FakeCloudStorage();
  const store = makeStore(fake);
  await store.load();
  fake.failNextSet = true;

  await assert.rejects(() => store.add(), CloudStoreError);

  assert.equal(store.total, 0);
  assert.equal(fake.data.size, 0);
});

test("некорректный текст не перезаписывает обстоятельства", async () => {
  const fake = new FakeCloudStorage();
  const store = makeStore(fake);
  await store.load();
  await store.add();
  await store.saveNote(1, "исходный текст");
  const before = fake.data.get("r0001");

  await assert.rejects(
    () => store.saveNote(1, "   "),
    NoteValidationError,
  );

  assert.equal(fake.data.get("r0001"), before);
  assert.equal(store.snapshot[0].note, "исходный текст");
});

test("на 1000 отказе запись останавливается", async () => {
  const fake = new FakeCloudStorage();
  seed(fake, 999);
  const store = makeStore(fake);
  await store.load();

  const last = await store.add();
  assert.equal(last.n, 1000);
  assert.equal(store.total, 1000);
  assert.equal(fake.data.size, 1000);
  await assert.rejects(() => store.add(), GoalReachedError);
  assert.equal(fake.data.size, 1000);
});

test("неизвестные ключи CloudStorage не считаются отказами", async () => {
  const fake = new FakeCloudStorage();
  fake.data.set("some_setting", "value");
  const store = makeStore(fake);

  assert.deepEqual(await store.load(), []);
  assert.equal(store.total, 0);
});

test("после удаления свободный ключ используется повторно", async () => {
  const fake = new FakeCloudStorage();
  seed(fake, 3);
  const store = makeStore(fake);
  await store.load();

  await store.remove(2);

  assert.equal(store.total, 2);
  assert.deepEqual(
    store.snapshot.map((record) => record.n),
    [1, 3],
  );
  assert.equal(fake.data.has("r0002"), false);

  const reopened = makeStore(fake);
  await reopened.load();
  assert.deepEqual(
    reopened.snapshot.map((record) => record.n),
    [1, 3],
  );
  const replacement = await reopened.add();
  assert.equal(replacement.n, 2);
  assert.equal(reopened.total, 3);

  await reopened.saveNote(2, "это уже другая запись");
  const finalCheck = makeStore(fake);
  await finalCheck.load();
  assert.equal(
    finalCheck.snapshot.find((record) => record.n === 2).note,
    "это уже другая запись",
  );
});

test("ошибка удаления не меняет локальный список", async () => {
  const fake = new FakeCloudStorage();
  seed(fake, 2);
  const store = makeStore(fake);
  await store.load();
  fake.failNextRemove = true;

  await assert.rejects(() => store.remove(1), CloudStoreError);

  assert.equal(store.total, 2);
  assert.equal(fake.data.has("r0001"), true);
});

test("после удаления можно снова достичь 1000", async () => {
  const fake = new FakeCloudStorage();
  seed(fake, 999);
  const store = makeStore(fake);
  await store.load();
  await store.add();
  await store.remove(500);

  const replacement = await store.add();

  assert.equal(replacement.n, 500);
  assert.equal(store.total, 1000);
});

test("неполный ответ CloudStorage не превращается в ложные записи", async () => {
  const fake = new FakeCloudStorage();
  seed(fake, 1);
  fake.omitKeys.add("r0001");
  const store = makeStore(fake);

  await assert.rejects(() => store.load(), CloudStoreError);
});
