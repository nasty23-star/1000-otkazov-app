import {
  GOAL,
  MAX_NOTE_LENGTH,
  buildCsv,
  confirmationFor,
  countCharacters,
  exportFilename,
  formatMoscow,
  orderedRecords,
  statsFor,
  activityStats,
  validateNote,
} from "./domain.js";
import {
  CloudRecordStore,
  CloudStoreError,
  GoalReachedError,
  NoteValidationError,
} from "./cloud-store.js";
import {
  hasCloudStorage,
  isInsideTelegram,
  setupTelegram,
} from "./telegram.js";

const byId = (id) => document.getElementById(id);
const webApp = window.Telegram?.WebApp;

const elements = {
  boot: byId("boot"),
  bootSpinner: byId("boot-spinner"),
  bootTitle: byId("boot-title"),
  bootText: byId("boot-text"),
  retryButton: byId("retry-button"),
  app: byId("app"),
  total: byId("total"),
  statusLabel: byId("status-label"),
  progress: byId("progress"),
  progressFill: byId("progress-fill"),
  remaining: byId("remaining"),
  nextMilestone: byId("next-milestone"),
  addButton: byId("add-button"),
  addLabel: byId("add-label"),
  statsButton: byId("stats-button"),
  journalButton: byId("journal-button"),
  csvButton: byId("csv-button"),
  afterDialog: byId("after-dialog"),
  celebration: byId("celebration"),
  celebrationKicker: byId("celebration-kicker"),
  celebrationText: byId("celebration-text"),
  afterEyebrow: byId("after-eyebrow"),
  afterTitle: byId("after-title"),
  afterDetail: byId("after-detail"),
  noteForm: byId("note-form"),
  noteInput: byId("note-input"),
  noteCount: byId("note-count"),
  noteError: byId("note-error"),
  noteSave: byId("note-save"),
  noteSkip: byId("note-skip"),
  undoAdd: byId("undo-add"),
  undoAddLabel: byId("undo-add-label"),
  statsDialog: byId("stats-dialog"),
  rhythmCard: byId("rhythm-card"),
  rhythmCaption: byId("rhythm-caption"),
  statWeeklyTotal: byId("stat-weekly-total"),
  statChart: byId("stat-chart"),
  statEmpty: byId("stat-empty"),
  statGrid: byId("stat-grid"),
  statLastSeven: byId("stat-last-seven"),
  statWithNotes: byId("stat-with-notes"),
  statNote: byId("stat-note"),
  journalDialog: byId("journal-dialog"),
  journalSummary: byId("journal-summary"),
  journalEmpty: byId("journal-empty"),
  journalList: byId("journal-list"),
  csvDialog: byId("csv-dialog"),
  csvSummary: byId("csv-summary"),
  downloadCsv: byId("download-csv"),
  copyCsv: byId("copy-csv"),
  csvFeedback: byId("csv-feedback"),
  csvFallback: byId("csv-fallback"),
  removeDialog: byId("remove-dialog"),
  removeDetail: byId("remove-detail"),
  removeError: byId("remove-error"),
  confirmRemove: byId("confirm-remove"),
  cancelRemove: byId("cancel-remove"),
  toast: byId("toast"),
};

let store = null;
let adding = false;
let savingNote = false;
let undoingAdd = false;
let currentAfterRecord = null;
let currentAfterNumber = null;
let removalSlot = null;
let removing = false;
let toastTimer = null;

setupTelegram(webApp);
wireEvents();
boot();

async function boot() {
  if (!isInsideTelegram(webApp)) {
    showBootMessage(
      "Открой через Telegram",
      "Этот мини-экран работает внутри Telegram. Открой бота и нажми кнопку «1000 отказов».",
    );
    return;
  }
  if (!hasCloudStorage(webApp)) {
    showBootMessage(
      "Нужно обновить Telegram",
      "В этой версии Telegram ещё нет CloudStorage. Обнови приложение и попробуй снова.",
    );
    return;
  }

  try {
    store = new CloudRecordStore(webApp.CloudStorage);
    await store.load();
    elements.boot.hidden = true;
    elements.app.hidden = false;
    render();
  } catch (error) {
    console.error(error);
    elements.bootSpinner.hidden = true;
    elements.bootTitle.textContent = "Не удалось загрузить записи";
    elements.bootText.textContent =
      error instanceof CloudStoreError && error.message.includes("Повреждена")
        ? `${error.message} Файл в облаке не изменён.`
        : "Проверь соединение с Telegram и попробуй ещё раз.";
    elements.retryButton.hidden = false;
  }
}

function showBootMessage(title, text) {
  elements.bootSpinner.hidden = true;
  elements.bootTitle.textContent = title;
  elements.bootText.textContent = text;
  elements.retryButton.hidden = true;
}

function wireEvents() {
  elements.retryButton.addEventListener("click", () => window.location.reload());
  elements.addButton.addEventListener("click", handleAdd);
  elements.statsButton.addEventListener("click", openStats);
  elements.journalButton.addEventListener("click", openJournal);
  elements.csvButton.addEventListener("click", openCsvDialog);
  elements.noteInput.addEventListener("input", handleNoteInput);
  elements.noteForm.addEventListener("submit", handleNoteSubmit);
  elements.noteSkip.addEventListener("click", () => closeAfterDialog());
  elements.undoAdd.addEventListener("click", handleUndoAdd);
  elements.downloadCsv.addEventListener("click", handleDownloadCsv);
  elements.copyCsv.addEventListener("click", handleCopyCsv);
  elements.journalList.addEventListener("click", handleJournalClick);
  elements.confirmRemove.addEventListener("click", handleConfirmRemove);
  elements.cancelRemove.addEventListener("click", () => {
    if (!removing) {
      elements.removeDialog.close();
    }
  });

  for (const button of document.querySelectorAll("[data-close]")) {
    button.addEventListener("click", () => {
      const dialog = button.closest("dialog");
      if (
        (dialog === elements.afterDialog && isAfterBusy()) ||
        (dialog === elements.removeDialog && removing)
      ) {
        return;
      }
      dialog?.close();
    });
  }

  for (const dialog of document.querySelectorAll("dialog.sheet")) {
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) {
        return;
      }
      if (
        (dialog === elements.afterDialog && isAfterBusy()) ||
        (dialog === elements.removeDialog && removing)
      ) {
        return;
      }
      const bounds = dialog.getBoundingClientRect();
      const outside =
        event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom;
      if (outside) {
        dialog.close();
      }
    });
  }

  elements.afterDialog.addEventListener("cancel", (event) => {
    if (isAfterBusy()) {
      event.preventDefault();
    }
  });
  elements.removeDialog.addEventListener("cancel", (event) => {
    if (removing) {
      event.preventDefault();
    }
  });
  elements.afterDialog.addEventListener("close", () => {
    currentAfterRecord = null;
    currentAfterNumber = null;
    resetAfterDialog();
  });
  elements.removeDialog.addEventListener("close", () => {
    removalSlot = null;
    removing = false;
    elements.removeError.hidden = true;
    elements.removeError.textContent = "";
    elements.confirmRemove.disabled = false;
    elements.cancelRemove.disabled = false;
    elements.confirmRemove.textContent = "Убрать из счёта";
  });
  elements.csvDialog.addEventListener("close", () => {
    elements.csvFallback.hidden = true;
    elements.csvFallback.value = "";
    elements.csvFeedback.textContent = "";
  });
}

function render() {
  if (!store) {
    return;
  }
  const total = store.total;
  const stats = statsFor(total);

  elements.total.textContent = String(total);
  elements.progressFill.style.width = `${Math.min(100, (total / GOAL) * 100)}%`;
  elements.progress.setAttribute("aria-valuenow", String(total));
  elements.statusLabel.textContent = stats.complete ? "Цель достигнута" : "В пути";
  elements.statusLabel.classList.toggle("is-complete", stats.complete);
  elements.remaining.textContent = stats.complete
    ? "Цель 1000 достигнута"
    : `До цели: ${stats.remaining}`;
  elements.nextMilestone.textContent = stats.nextMilestone
    ? `Следующая отметка: ${stats.nextMilestone}`
    : "1000 из 1000";

  elements.addButton.disabled = stats.complete || adding;
  elements.addButton.setAttribute("aria-busy", String(adding));
  elements.addLabel.textContent = stats.complete
    ? "Цель достигнута"
    : adding
      ? "Сохраняю…"
      : "Добавить отказ";
}

async function handleAdd() {
  if (!store || adding || store.total >= GOAL) {
    return;
  }
  adding = true;
  render();
  let addedRecord = null;
  try {
    addedRecord = await store.add();
    pulseHaptic("light");
  } catch (error) {
    console.error(error);
    if (error instanceof GoalReachedError) {
      showToast("Цель 1000 уже достигнута.");
    } else {
      showToast("Не удалось сохранить отказ. Проверь соединение и попробуй ещё раз.");
    }
  } finally {
    adding = false;
    render();
  }
  if (addedRecord) {
    openAfterDialog(addedRecord, store.total);
  }
}

function openAfterDialog(record, number) {
  currentAfterRecord = record;
  currentAfterNumber = number;
  const copy = confirmationFor(number);
  elements.afterEyebrow.textContent = copy.eyebrow;
  elements.afterTitle.textContent = copy.title;
  elements.afterDetail.textContent = copy.detail;
  elements.afterDetail.hidden = copy.detail === "";

  if (copy.milestone) {
    elements.celebration.className =
      copy.milestone.kind === "goal"
        ? "celebration celebration--goal"
        : "celebration";
    elements.celebrationKicker.textContent = copy.milestone.kicker;
    elements.celebrationText.textContent = copy.milestone.text;
    elements.celebration.hidden = false;
    pulseHaptic("success");
  } else {
    elements.celebration.hidden = true;
  }

  resetAfterDialog();
  showDialog(elements.afterDialog);
}

function isAfterBusy() {
  return savingNote || undoingAdd;
}

function setAfterBusy(busy) {
  elements.noteInput.disabled = busy;
  elements.noteSave.disabled = busy;
  elements.noteSkip.disabled = busy;
  elements.undoAdd.disabled = busy;
}

function finishAfterBusy() {
  savingNote = false;
  undoingAdd = false;
  setAfterBusy(false);
  elements.noteSave.textContent = "Сохранить обстоятельства";
  elements.undoAddLabel.textContent = "Отменить добавление";
}

function resetAfterDialog() {
  finishAfterBusy();
  elements.noteInput.value = "";
  elements.noteInput.removeAttribute("aria-invalid");
  elements.noteError.textContent = "";
  elements.noteError.hidden = true;
  elements.noteCount.classList.remove("is-over");
  elements.noteCount.textContent = `0 / ${MAX_NOTE_LENGTH}`;
}

function closeAfterDialog() {
  if (!isAfterBusy()) {
    elements.afterDialog.close();
  }
}

function handleNoteInput() {
  const length = countCharacters(elements.noteInput.value);
  elements.noteCount.textContent = `${length} / ${MAX_NOTE_LENGTH}`;
  elements.noteCount.classList.toggle("is-over", length > MAX_NOTE_LENGTH);
  elements.noteError.hidden = true;
  elements.noteInput.removeAttribute("aria-invalid");
}

async function handleNoteSubmit(event) {
  event.preventDefault();
  if (!store || !currentAfterRecord || isAfterBusy()) {
    return;
  }

  const record = currentAfterRecord;
  const number = currentAfterNumber;
  const validation = validateNote(record, elements.noteInput.value);
  if (!validation.ok) {
    showNoteError(validation.message);
    return;
  }

  savingNote = true;
  setAfterBusy(true);
  elements.noteSave.textContent = "Сохраняю…";
  elements.noteError.hidden = true;

  try {
    await store.saveNote(record.n, validation.text);
    elements.afterDialog.close();
    showToast(`Обстоятельства для отказа №${number} сохранены.`);
  } catch (error) {
    console.error(error);
    savingNote = false;
    setAfterBusy(false);
    showNoteError(
      error instanceof NoteValidationError
        ? error.message
        : "Не удалось сохранить обстоятельства. Проверь соединение и попробуй ещё раз.",
    );
  } finally {
    if (elements.afterDialog.open) {
      finishAfterBusy();
    }
  }
}

async function handleUndoAdd() {
  if (!store || !currentAfterRecord || isAfterBusy()) {
    return;
  }

  const record = currentAfterRecord;
  undoingAdd = true;
  setAfterBusy(true);
  elements.undoAddLabel.textContent = "Отменяю…";
  elements.noteError.hidden = true;

  try {
    await store.remove(record.n);
    elements.afterDialog.close();
    render();
    showToast("Добавление отменено. Отказ убран из счёта.");
  } catch (error) {
    console.error(error);
    finishAfterBusy();
    showAfterError(
      "Не удалось отменить добавление. Проверь соединение и попробуй ещё раз.",
    );
    elements.undoAdd.focus();
  }
}

function showAfterError(message, { invalidNote = false } = {}) {
  elements.noteError.textContent = message;
  elements.noteError.hidden = false;
  if (invalidNote) {
    elements.noteInput.setAttribute("aria-invalid", "true");
    elements.noteInput.focus();
  } else {
    elements.noteInput.removeAttribute("aria-invalid");
  }
}

function showNoteError(message) {
  showAfterError(message, { invalidNote: true });
}

function openStats() {
  if (!store) {
    return;
  }
  const stats = activityStats(store.snapshot);
  const hasRecords = stats.total > 0;

  elements.rhythmCard.hidden = !hasRecords;
  elements.statGrid.hidden = !hasRecords;
  elements.statEmpty.hidden = hasRecords;
  elements.statNote.hidden = !hasRecords;

  if (hasRecords) {
    elements.statWeeklyTotal.textContent = String(stats.weeklyTotal);
    elements.statLastSeven.textContent = String(stats.last7Days);
    elements.statWithNotes.textContent =
      `${stats.withNotes} из ${stats.total}`;
    renderRhythmChart(stats.weekly);
    elements.statNote.textContent =
      stats.weeklyTotal === 0
        ? "За последние 8 недель записей нет — общий счёт остался прежним."
        : "Каждый столбик — календарная неделя, последний — текущая.";
  }
  showDialog(elements.statsDialog);
}

function renderRhythmChart(weeks) {
  elements.statChart.replaceChildren();
  const max = Math.max(1, ...weeks.map((week) => week.count));

  for (const week of weeks) {
    const column = document.createElement("div");
    column.className = `rhythm-column${week.isCurrent ? " is-current" : ""}`;

    const value = document.createElement("span");
    value.className = "rhythm-value";
    value.textContent = String(week.count);

    const track = document.createElement("div");
    track.className = "rhythm-track";
    const fill = document.createElement("div");
    fill.className = "rhythm-fill";
    if (week.count > 0) {
      fill.style.height = `${Math.max(10, (week.count / max) * 100)}%`;
    }
    track.append(fill);

    const label = document.createElement("span");
    label.className = "rhythm-label";
    label.textContent = week.label;

    column.append(value, track, label);
    elements.statChart.append(column);
  }

  elements.statChart.setAttribute(
    "aria-label",
    `Отказы по неделям: ${weeks.map((week) => `${week.label} — ${week.count}`).join(", ")}`,
  );
}

function openJournal() {
  if (!store) {
    return;
  }
  renderJournal();
  showDialog(elements.journalDialog);
}

function renderJournal() {
  const ordered = orderedRecords(store.snapshot);
  const count = ordered.length;
  elements.journalSummary.hidden = count === 0;
  elements.journalSummary.textContent = `${count} ${recordWord(count)}. Если ответ в итоге оказался положительным, такой отказ можно убрать из счёта.`;
  elements.journalEmpty.hidden = count !== 0;
  elements.journalList.replaceChildren();

  const newestFirst = ordered
    .map((record, index) => ({ record, number: index + 1 }))
    .reverse();
  for (const { record, number } of newestFirst) {
    const item = document.createElement("li");
    item.className = "journal-item";

    const body = document.createElement("div");
    const meta = document.createElement("div");
    meta.className = "journal-item__meta";
    const numberLabel = document.createElement("span");
    numberLabel.className = "journal-item__number";
    numberLabel.textContent = `№ ${number}`;
    const time = document.createElement("time");
    time.dateTime = record.at;
    time.textContent = formatMoscow(record.at);
    meta.append(numberLabel, time);

    const note = document.createElement("p");
    note.className = record.note ? "journal-item__note" : "journal-item__no-note";
    note.textContent = record.note || "Без обстоятельств";
    body.append(meta, note);

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "journal-item__remove";
    removeButton.dataset.removeSlot = String(record.n);
    removeButton.textContent = "Убрать";
    removeButton.setAttribute(
      "aria-label",
      `Убрать отказ №${number} из счёта`,
    );

    item.append(body, removeButton);
    elements.journalList.append(item);
  }
}

function handleJournalClick(event) {
  const button = event.target.closest?.("button[data-remove-slot]");
  if (!button) {
    return;
  }
  const slot = Number(button.dataset.removeSlot);
  if (Number.isInteger(slot)) {
    openRemoveDialog(slot);
  }
}

function openRemoveDialog(slot) {
  if (!store) {
    return;
  }
  const ordered = orderedRecords(store.snapshot);
  const index = ordered.findIndex((record) => record.n === slot);
  if (index === -1) {
    showToast("Эта запись уже удалена.");
    renderJournal();
    return;
  }

  removalSlot = slot;
  const record = ordered[index];
  elements.removeDetail.textContent =
    `Запись №${index + 1} от ${formatMoscow(record.at)} будет удалена из журнала. ` +
    "Счёт уменьшится на 1. Обстоятельства этой записи тоже будут удалены.";
  elements.removeError.hidden = true;
  elements.removeError.textContent = "";
  elements.confirmRemove.disabled = false;
  elements.cancelRemove.disabled = false;
  elements.confirmRemove.textContent = "Убрать из счёта";
  showDialog(elements.removeDialog);
}

async function handleConfirmRemove() {
  if (!store || removalSlot === null || removing) {
    return;
  }
  removing = true;
  elements.confirmRemove.disabled = true;
  elements.cancelRemove.disabled = true;
  elements.confirmRemove.textContent = "Убираю…";
  elements.removeError.hidden = true;

  try {
    await store.remove(removalSlot);
    removing = false;
    elements.removeDialog.close();
    elements.journalDialog.close();
    render();
    showToast("Отказ убран из счёта.");
  } catch (error) {
    console.error(error);
    removing = false;
    elements.confirmRemove.disabled = false;
    elements.cancelRemove.disabled = false;
    elements.confirmRemove.textContent = "Убрать из счёта";
    elements.removeError.textContent =
      "Не удалось убрать отказ. Проверь соединение и попробуй ещё раз.";
    elements.removeError.hidden = false;
  }
}

let csvText = "";

function openCsvDialog() {
  if (!store) {
    return;
  }
  csvText = buildCsv(store.snapshot);
  const count = store.total;
  elements.csvSummary.textContent =
    count === 0
      ? "Записей пока нет — файл будет только с заголовком."
      : `В файле ${count} ${recordWord(count)}.`;
  elements.csvFeedback.textContent = "";
  elements.csvFallback.hidden = true;
  elements.csvFallback.value = "";
  showDialog(elements.csvDialog);
}

function handleDownloadCsv() {
  if (!store) {
    return;
  }
  csvText = buildCsv(store.snapshot);
  try {
    const blob = new Blob([csvText], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = exportFilename();
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    elements.csvFeedback.textContent =
      "Файл готов. Если скачивание не началось, нажми «Скопировать CSV».";
  } catch (error) {
    console.error(error);
    elements.csvFeedback.textContent =
      "Не удалось запустить скачивание. Нажми «Скопировать CSV».";
  }
}

async function handleCopyCsv() {
  if (!store) {
    return;
  }
  csvText = buildCsv(store.snapshot);
  try {
    if (!navigator.clipboard?.writeText) {
      throw new Error("Clipboard API недоступен.");
    }
    await navigator.clipboard.writeText(csvText);
    elements.csvFallback.hidden = true;
    elements.csvFeedback.textContent = "CSV скопирован в буфер обмена.";
  } catch (error) {
    console.error(error);
    elements.csvFallback.value = csvText;
    elements.csvFallback.hidden = false;
    elements.csvFallback.focus();
    elements.csvFallback.select();
    elements.csvFeedback.textContent =
      "Автоматически скопировать не получилось. Выдели текст ниже и скопируй вручную.";
  }
}

function recordWord(count) {
  const rule = new Intl.PluralRules("ru-RU").select(count);
  if (rule === "one") {
    return "запись";
  }
  if (rule === "few") {
    return "записи";
  }
  return "записей";
}

function showDialog(dialog) {
  if (dialog.open) {
    return;
  }
  if (typeof dialog.showModal === "function") {
    dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
}

function showToast(message) {
  window.clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.add("is-visible");
  toastTimer = window.setTimeout(() => {
    elements.toast.classList.remove("is-visible");
  }, 3800);
}

function pulseHaptic(kind) {
  try {
    if (kind === "success") {
      webApp?.HapticFeedback?.notificationOccurred?.("success");
    } else {
      webApp?.HapticFeedback?.impactOccurred?.(kind);
    }
  } catch {
    // Необязательная вибрация: без неё всё работает.
  }
}
