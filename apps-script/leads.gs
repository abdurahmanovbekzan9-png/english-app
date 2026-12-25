/**
 * Заявки из Mini App. Два вида:
 *   • «Быстрая заявка» (стартовый экран): имя + телефон → задача колл-центру «перезвонить сегодня».
 *   • «Запись на диагностику» (кнопка в боте): ученик сам выбирает день и время →
 *     задача колл-центру «подтвердить запись и передать админу». Занятое время другим уже не показывается.
 *
 * КАК ПОДКЛЮЧИТЬ (один раз):
 * 1. Откройте ваш проект Google Apps Script (тот, чья ссылка стоит в API_URL в index.html).
 * 2. Файл leads: замените весь код на этот (или «+» → «Скрипт» → leads, если файла ещё нет).
 * 3. В вашей функции doPost(e), сразу после строки, где разбирается JSON (что-то вроде
 *      var body = JSON.parse(e.postData.contents);
 *    должна быть строка (если уже есть — ничего не делайте):
 *      if (body.action == "lead") return handleLead(body);
 * 4. «Настройки проекта» (шестерёнка) → «Свойства скрипта»:
 *      BOT_TOKEN     — токен вашего бота от @BotFather
 *      LEADS_CHAT_ID — куда присылать заявки: ID менеджера или группы
 *                      (у группы ID начинается с минуса, например -1001234567890;
 *                       бот должен быть добавлен в эту группу)
 *    Для amoCRM:
 *      AMO_DOMAIN     — адрес вашей amoCRM без https://, например orientenglish.amocrm.ru
 *      AMO_TOKEN      — долгосрочный токен (amoCRM → amoМаркет → ⋮ → «Создать интеграцию»
 *                       → «Внешняя интеграция» → после сохранения вкладка «Ключи и доступы»
 *                       → «Долгосрочный токен» → выберите срок → скопируйте)
 *      AMO_PIPELINE_ID — (необязательно) ID воронки, если сделки нужны не в основной воронке
 *      AMO_STATUS_ID  — (необязательно) ID этапа воронки для новых заявок. Создать этап «ТЕЛЕГРАМ БОТ»
 *                       и прописать его сюда автоматически: выберите функцию amoCreateStage → «Выполнить».
 *      AMO_CALLCENTER_USER_ID — (необязательно) ID сотрудника колл-центра, кому ставить задачи.
 *                       Узнать ID: выберите вверху функцию amoUsers → «Выполнить» → смотрите «Журнал».
 *                       Если не указать — задача достанется ответственному по сделке
 *                       (как настроено распределение в вашей amoCRM).
 * 5. «Начать развёртывание» → «Управление развёртываниями» → карандаш → Версия: «Новая версия» → «Развернуть».
 *    Ссылка API_URL при этом не меняется.
 *
 * ЗАПИСИ НА ДИАГНОСТИКУ хранятся на листе «Диагностика» (создастся сам).
 * Чтобы освободить время (ученик отменил) — напишите в колонке «Статус» слово «Отмена»
 * или удалите строку. Это время снова появится в списке.
 *
 * ЗАЩИТА ЗАЯВОК: заявка принимается, только если она пришла из Telegram (проверяется подпись
 * Telegram — функция checkTelegramSignature_ из students.gs), и не больше LEAD_LIMIT заявок в час
 * с одного аккаунта Telegram.
 *
 * ПОДТВЕРЖДЕНИЕ И НАПОМИНАНИЯ: сразу после записи ученику в бот приходит подтверждение,
 * затем напоминания за день и за 2 часа с кнопками «Приду» / «Перенести».
 *   «Приду»     → в колонке «Статус» появится «Подтвердил в боте», менеджеру придёт сообщение, в amoCRM примечание.
 *   «Перенести» → «Отмена — перенос», время освобождается, ученику кнопка выбора нового времени,
 *                 менеджеру сообщение, в amoCRM задача колл-центру «связаться».
 * Включается один раз: функция setupBotLang (bot.gs) или setupReminders → «Выполнить».
 * Необязательно в «Свойствах скрипта»: DIAG_ADDRESS — адрес центра (рус.), DIAG_ADDRESS_UZ — адрес (узб.),
 * их увидят записавшиеся на офлайн-диагностику.
 */

// ===== Расписание диагностики (меняйте здесь) =====
var DIAG = {
  days: [1, 2, 3, 4, 5, 6],   // дни недели: 1 = пн … 6 = сб, 0 = вс
  from: "06:00",              // первая запись
  to: "22:00",                // к этому времени диагностика должна закончиться
  step: 30,                   // минут на одну диагностику
  perSlot: 1,                 // сколько учеников на одно время
  aheadDays: 7,               // на сколько рабочих дней вперёд показывать время
  noticeMin: 60               // нельзя записаться раньше, чем через столько минут
};
var DIAG_SHEET = "Диагностика";
var TZ_OFFSET_H = 5;          // Ташкент, UTC+5
var WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
var LEAD_LIMIT = 3;           // не больше стольких заявок в час с одного аккаунта Telegram
var DIAG_HEAD = ["Время диагностики", "Имя", "Телефон", "Формат", "Возраст", "Город", "Комментарий", "Telegram", "ID",
                 "Статус", "Создано", "Язык", "Код", "Напоминание за день", "Напоминание за 2 часа", "amoCRM", "Язык сообщений"];

function handleLead(body) {
  var out;
  try {
    if (body.kind == "slots") out = { ok: true, days: freeSlots_() };
    else out = saveLead_(body);
  } catch (err) {
    console.error("lead: " + err); if (typeof noteError_ == "function") noteError_("заявка не сохранилась", err, true);
    out = { ok: false, reason: "error" };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function saveLead_(body) {
  function f(k, n) { return String(body[k] || "").slice(0, n || 100); }
  var props = PropertiesService.getScriptProperties();
  var token = props.getProperty("BOT_TOKEN");

  // Защита: заявка должна прийти из Telegram (проверяем подпись) — так никто не сможет засыпать amoCRM фейками
  var init = token ? checkTelegramSignature_(String(body.init || ""), token) : null;   // функция из students.gs
  if (!init || !init.user) return { ok: false, reason: "no_telegram" };
  var tgUser = JSON.parse(init.user);
  var uid = String(tgUser.id), user = String(tgUser.username || "").slice(0, 60);
  // …и не чаще LEAD_LIMIT заявок в час с одного аккаунта
  var cache = CacheService.getScriptCache(), ck = "lead_" + uid, cnt = Number(cache.get(ck) || 0);
  if (cnt >= LEAD_LIMIT) return { ok: false, reason: "limit" };

  var kind = body.kind == "book" ? "book" : "quick";
  var name = f("name"), phone = f("phone", 30), fmt = f("fmt", 20), time = f("time", 20),
      age = f("age", 20), city = f("city", 50), msg = f("msg", 500), lvl = f("lvl", 20),
      slot = f("slot", 20), lang = f("lang", 20);
  // Язык сообщений ученику: из приложения, иначе сохранённый в боте, иначе по языку диагностики
  var ui = body.ui == "uz" || body.ui == "ru" ? body.ui : (botLang_(uid) || (/узб/i.test(lang) ? "uz" : "ru"));
  if (name.trim().length < 2 || phone.replace(/\D/g, "").length < 9) return { ok: false, reason: "bad_form" };
  var ss = book_();
  var slotDate = null, slotText = "", code = "";

  // 0) Запись на конкретное время: проверяем, что время ещё свободно, и сразу занимаем его
  if (kind == "book") {
    slotDate = parseSlot_(slot);
    if (!slotDate) return { ok: false, reason: "bad_slot" };
    code = Utilities.getUuid().replace(/-/g, "").slice(0, 12);
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      // Не больше одной будущей записи на один аккаунт Telegram (чтобы никто не занял всё время)
      if (hasActiveBooking_(uid)) return { ok: false, reason: "already" };
      var free = freeSlots_().some(function (d) { return d.date == slot.slice(0, 10) && d.slots.indexOf(slot.slice(11)) >= 0; });
      if (!free) return { ok: false, reason: "taken" };
      var dsh = diagSheet_(ss);
      dsh.appendRow([slotDate, cell_(name), cell_(phone), cell_(fmt), cell_(age), cell_(city), cell_(msg, 500), user ? cell_("@" + user) : "", uid, "Новая", new Date(), cell_(lang),
                     code, "", "", "", ui]);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
    slotText = slotLabel_(slotDate);
  }
  cache.put(ck, String(cnt + 1), 3600);

  // 1) Сохраняем в лист «Заявки» той же таблицы
  var sh = ss.getSheetByName("Заявки") || ss.insertSheet("Заявки");
  if (sh.getLastRow() == 0) sh.appendRow(["Дата", "Имя", "Телефон", "Формат", "Когда удобно", "Возраст", "Город", "Комментарий", "Уровень в приложении", "Telegram", "ID", "Тип"]);
  if (!sh.getRange(1, 12).getValue()) sh.getRange(1, 12).setValue("Тип");
  if (!sh.getRange(1, 13).getValue()) sh.getRange(1, 13).setValue("Язык");
  sh.appendRow([new Date(), cell_(name), cell_(phone), cell_(fmt), kind == "book" ? slotText : cell_(time), cell_(age), cell_(city), cell_(msg, 500), cell_(lvl), user ? cell_("@" + user) : "", uid,
                kind == "book" ? "Запись на диагностику" : "Быстрая заявка", cell_(lang)]);

  // 2) Присылаем менеджеру в Telegram
  var chat = props.getProperty("LEADS_CHAT_ID");
  if (token && chat) {
    var text = (kind == "book" ? "🗓 Запись на диагностику: " + slotText + "\n\n" : "🔔 Быстрая заявка — перезвонить\n\n") +
      "👤 " + name + "\n" +
      "📞 " + phone + "\n" +
      (lang ? "🗣 Язык диагностики: " + lang + "\n" : "") +
      (fmt ? "🏫 Формат: " + fmt + "\n" : "") +
      (kind != "book" && time ? "🕐 Когда: " + time + "\n" : "") +
      (age ? "🎂 Возраст: " + age + "\n" : "") +
      (city ? "📍 Город: " + city + "\n" : "") +
      (msg ? "💬 " + msg + "\n" : "") +
      (lvl ? "🎯 Уровень в приложении: " + lvl + "\n" : "") +
      (user ? "✈️ @" + user + "\n" : "") +
      (typeof refLine_ == "function" ? refLine_(uid) : "");   // кто пригласил (файл league.gs)
    UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify({ chat_id: chat, text: text }),
      muteHttpExceptions: true
    });
  }

  // 3) Сделка + контакт + задача колл-центру в amoCRM
  var leadId = null;
  try {
    leadId = sendToAmo({ kind: kind, slot: slotDate, lang: lang, name: name, phone: phone, fmt: fmt, time: time, age: age, city: city, msg: msg, lvl: lvl, user: user });
  } catch (err) {
    console.error("amoCRM: " + err); if (typeof noteError_ == "function") noteError_("заявка не ушла в amoCRM", err, true);
  }

  // 4) Подтверждение ученику в бот + запоминаем его язык
  try {
    if (kind == "book") {
      if (leadId) { var fr = diagFind_(code); if (fr) fr.sh.getRange(fr.row, 16).setValue(String(leadId)); }
      sendDiagMsg_("booked", uid, ui, slotDate, fmt, code);
    } else {
      tg_("sendMessage", { chat_id: uid, parse_mode: "HTML", text: tx_(ui, "quickTitle") });
    }
    saveSub_(tgUser, ui, "");
  } catch (err) {
    console.error("confirm: " + err);
  }

  return { ok: true, slot: slotText };
}

function sendToAmo(d) {
  var props  = PropertiesService.getScriptProperties();
  var domain = String(props.getProperty("AMO_DOMAIN") || "").replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  var token  = props.getProperty("AMO_TOKEN");
  if (!domain || !token) return null;
  var base = "https://" + domain + "/api/v4";
  var headers = { Authorization: "Bearer " + token };
  var book = d.kind == "book" && d.slot;
  var when = book ? slotLabel_(d.slot) : "";
  var cc = Number(props.getProperty("AMO_CALLCENTER_USER_ID"));
  var langTxt = d.lang ? " (язык: " + d.lang + ")" : "";

  var lead = {
    name: (book ? "Диагностика " + when + ": " : "Быстрая заявка (Mini App): ") + d.name,
    _embedded: {
      tags: (book ? [{ name: "Mini App" }, { name: "Диагностика" }, { name: "Запись через бота" }]
                  : [{ name: "Mini App" }, { name: "Быстрая заявка" }]).concat(d.lang ? [{ name: d.lang }] : []),
      contacts: [{
        first_name: d.name,
        custom_fields_values: [{ field_code: "PHONE", values: [{ value: d.phone, enum_code: "MOB" }] }]
      }]
    }
  };
  var pipeline = Number(props.getProperty("AMO_PIPELINE_ID"));
  if (pipeline) lead.pipeline_id = pipeline;
  var status = Number(props.getProperty("AMO_STATUS_ID"));   // этап воронки, например «ТЕЛЕГРАМ БОТ»
  if (status) lead.status_id = status;
  if (cc) lead.responsible_user_id = cc;

  var res = UrlFetchApp.fetch(base + "/leads/complex", {
    method: "post", contentType: "application/json", headers: headers,
    payload: JSON.stringify([lead]), muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 300) throw new Error(res.getResponseCode() + " " + res.getContentText().slice(0, 300));
  var created = JSON.parse(res.getContentText());
  var leadId = created && created[0] && created[0].id;
  if (!leadId) return null;

  // Все ответы из анкеты — примечанием в сделке
  var note = (book ? "Запись на диагностику через Telegram-бота\nВремя: " + when : "Быстрая заявка из Telegram Mini App") +
    (d.lang ? "\nЯзык диагностики: " + d.lang : "") +
    (d.fmt ? "\nФормат: " + d.fmt : "") + (!book && d.time ? "\nКогда удобно: " + d.time : "") +
    (d.age ? "\nВозраст: " + d.age : "") + (d.city ? "\nГород: " + d.city : "") +
    (d.msg ? "\nКомментарий: " + d.msg : "") + (d.lvl ? "\nУровень в приложении: " + d.lvl : "") +
    (d.user ? "\nTelegram: @" + d.user : "");
  UrlFetchApp.fetch(base + "/leads/" + leadId + "/notes", {
    method: "post", contentType: "application/json", headers: headers,
    payload: JSON.stringify([{ note_type: "common", params: { text: note } }]), muteHttpExceptions: true
  });

  // Задача колл-центру
  var task = {
    entity_id: leadId,
    entity_type: "leads",
    task_type_id: 1, // «Связаться»
    complete_till: Math.floor(taskDeadline_(d.kind, d.slot, new Date()).getTime() / 1000),
    text: book
      ? "Ученик записался на диагностику: " + when + (d.fmt ? " (" + d.fmt + ")" : "") + langTxt + ". Позвонить, подтвердить запись и поставить задачу админу."
      : "Быстрая заявка из Mini App" + langTxt + ". Перезвонить: " + d.name + ", " + d.phone + "."
  };
  if (cc) task.responsible_user_id = cc;
  var tr = UrlFetchApp.fetch(base + "/tasks", {
    method: "post", contentType: "application/json", headers: headers,
    payload: JSON.stringify([task]), muteHttpExceptions: true
  });
  if (tr.getResponseCode() >= 300) console.error("amo task " + tr.getResponseCode() + " " + tr.getContentText().slice(0, 300));
  return leadId;
}

// ===== Время и слоты (всё считается по Ташкенту, UTC+5) =====

// Дата-время по Ташкенту → настоящий момент времени
function tashDate_(y, m, d, hh, mm) { return new Date(Date.UTC(y, m, d, hh || 0, mm || 0) - TZ_OFFSET_H * 3600000); }
// Момент времени → части даты по Ташкенту
function tashParts_(dt) {
  var t = new Date(dt.getTime() + TZ_OFFSET_H * 3600000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate(), wd: t.getUTCDay(), hh: t.getUTCHours(), mm: t.getUTCMinutes() };
}
function pad_(n) { return (n < 10 ? "0" : "") + n; }
function hm_(s) { var p = String(s).split(":"); return Number(p[0]) * 60 + Number(p[1] || 0); }
function slotKey_(dt) { var p = tashParts_(dt); return p.y + "-" + pad_(p.m + 1) + "-" + pad_(p.d) + " " + pad_(p.hh) + ":" + pad_(p.mm); }
function slotLabel_(dt) { var p = tashParts_(dt); return WD[p.wd] + " " + pad_(p.d) + "." + pad_(p.m + 1) + " в " + pad_(p.hh) + ":" + pad_(p.mm); }
function parseSlot_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(s));
  if (!m) return null;
  return tashDate_(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
}

// Все возможные слоты на ближайшие рабочие дни, без прошедших и занятых
function allSlots_(now, taken) {
  var days = [], p = tashParts_(now), earliest = now.getTime() + DIAG.noticeMin * 60000;
  var from = hm_(DIAG.from), to = hm_(DIAG.to);
  for (var i = 0; days.length < DIAG.aheadDays && i < 31; i++) {
    var day = tashDate_(p.y, p.m, p.d + i, 0, 0), dp = tashParts_(day);
    if (DIAG.days.indexOf(dp.wd) < 0) continue;
    var slots = [];
    for (var t = from; t + DIAG.step <= to; t += DIAG.step) {
      var s = tashDate_(dp.y, dp.m, dp.d, Math.floor(t / 60), t % 60);
      if (s.getTime() < earliest) continue;
      if ((taken[slotKey_(s)] || 0) >= DIAG.perSlot) continue;
      slots.push(pad_(Math.floor(t / 60)) + ":" + pad_(t % 60));
    }
    if (slots.length) days.push({ date: dp.y + "-" + pad_(dp.m + 1) + "-" + pad_(dp.d), label: WD[dp.wd] + ", " + dp.d + "." + pad_(dp.m + 1), today: i == 0, slots: slots });
  }
  return days;
}

function freeSlots_() {
  var taken = {}, sh = book_().getSheetByName(DIAG_SHEET);
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 10).getValues().forEach(function (r) {
      if (!(r[0] instanceof Date)) return;
      if (/отмен|cancel/i.test(String(r[9]))) return;
      var k = slotKey_(r[0]);
      taken[k] = (taken[k] || 0) + 1;
    });
  }
  return allSlots_(new Date(), taken);
}

// Срок задачи колл-центру.
// Быстрая заявка — сегодня до конца рабочего дня; если заявка пришла вечером/в выходной — следующий рабочий день до 12:00.
// Запись — до конца рабочего дня, но не позже чем за час до диагностики (и не раньше чем через 15 минут).
function taskDeadline_(kind, slot, now) {
  var p = tashParts_(now), to = hm_(DIAG.to);
  var endToday = tashDate_(p.y, p.m, p.d, Math.floor(to / 60), to % 60);
  var deadline;
  if (DIAG.days.indexOf(p.wd) >= 0 && now.getTime() < endToday.getTime() - 60 * 60000) {
    deadline = endToday;
  } else {
    for (var i = 1; i < 8; i++) {
      var d = tashDate_(p.y, p.m, p.d + i, 12, 0);
      if (DIAG.days.indexOf(tashParts_(d).wd) >= 0) { deadline = d; break; }
    }
  }
  if (kind == "book" && slot) {
    var before = new Date(slot.getTime() - 60 * 60000);
    if (before < deadline) deadline = before;
  }
  var min = new Date(now.getTime() + 15 * 60000);
  return deadline < min ? min : deadline;
}

/** Текст для ячейки таблицы: обрезает длину и не даёт тексту стать формулой.
 *  Имя вроде «=HYPERLINK(...)» таблица посчитала бы формулой — апостроф впереди делает его обычным текстом
 *  (сам апостроф в ячейке не виден). */
function cell_(v, n) {
  var s = String(v == null ? "" : v).slice(0, n || 200);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function book_() {
  return SpreadsheetApp.getActiveSpreadsheet() ||
         SpreadsheetApp.openById("1o_NBtHhbU1r1NmKpcDRkcYRNEfMRQmQyqHGPIWt-GSU");
}
/** Есть ли у этого Telegram ID запись на будущее время, которая не отменена. */
function hasActiveBooking_(uid) {
  var sh = book_().getSheetByName(DIAG_SHEET);
  if (!sh || sh.getLastRow() < 2) return false;
  var now = Date.now();
  return sh.getRange(2, 1, sh.getLastRow() - 1, 10).getValues().some(function (r) {
    return String(r[8]) == String(uid) && r[0] instanceof Date && r[0].getTime() > now && !/отмен|cancel/i.test(String(r[9]));
  });
}

function diagSheet_(ss) {
  var sh = ss.getSheetByName(DIAG_SHEET) || ss.insertSheet(DIAG_SHEET);
  if (sh.getLastRow() == 0) {
    sh.appendRow(DIAG_HEAD);
    sh.getRange("A:A").setNumberFormat("dd.MM.yyyy HH:mm");
    sh.setFrozenRows(1);
  } else {
    // Старый лист: дописываем новые заголовки (Код, Напоминания, amoCRM, Язык сообщений)
    var h = sh.getRange(1, 1, 1, DIAG_HEAD.length).getValues()[0];
    for (var i = 0; i < DIAG_HEAD.length; i++) if (!h[i]) sh.getRange(1, i + 1).setValue(DIAG_HEAD[i]);
  }
  return sh;
}

// ===== Для проверки: выберите функцию вверху редактора и нажмите «Выполнить» =====

/** Создаёт тестовую быструю заявку в amoCRM (сделка + задача колл-центру). */
function testAmo() {
  sendToAmo({ kind: "quick", lang: "Русский", name: "Тест Mini App", phone: "+998900000000", fmt: "", time: "", age: "", city: "", msg: "Тестовая заявка, можно удалить", lvl: "", user: "" });
}
/** Создаёт тестовую запись на диагностику в amoCRM на первое свободное время (в таблицу не пишет). */
function testAmoBooking() {
  var d = freeSlots_().filter(function (x) { return x.slots.length; })[0];
  sendToAmo({ kind: "book", lang: "Узбекский", slot: parseSlot_(d.date + " " + d.slots[0]), name: "Тест запись", phone: "+998900000000", fmt: "Офлайн", time: "", age: "25–34", city: "Ташкент", msg: "Тест, можно удалить", lvl: "", user: "" });
}
/** Показывает в «Журнале» свободное время на ближайшие дни. */
function testSlots() {
  freeSlots_().forEach(function (d) { console.log(d.label + ": " + d.slots.join(" ")); });
}
/** Показывает в «Журнале» сотрудников amoCRM и их ID (для AMO_CALLCENTER_USER_ID). */
function amoUsers() {
  var props  = PropertiesService.getScriptProperties();
  var domain = String(props.getProperty("AMO_DOMAIN") || "").replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  var res = UrlFetchApp.fetch("https://" + domain + "/api/v4/users?limit=250", {
    headers: { Authorization: "Bearer " + props.getProperty("AMO_TOKEN") }, muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 300) { console.log("Ошибка " + res.getResponseCode() + ": " + res.getContentText().slice(0, 300)); return; }
  (JSON.parse(res.getContentText())._embedded.users || []).forEach(function (u) { console.log(u.id + " — " + u.name + " (" + u.email + ")"); });
}

/** Создаёт в воронке этап «ТЕЛЕГРАМ БОТ» (вторым, сразу после первого этапа — первый этап
 *  не трогаем: туда кладут заявки другие интеграции, например Facebook)
 *  и сохраняет его ID в свойство AMO_STATUS_ID. Если этап уже есть — просто сохраняет его ID. */
function amoCreateStage() {
  var NAME = "ТЕЛЕГРАМ БОТ";
  var props  = PropertiesService.getScriptProperties();
  var domain = String(props.getProperty("AMO_DOMAIN") || "").replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  var headers = { Authorization: "Bearer " + props.getProperty("AMO_TOKEN") };
  var base = "https://" + domain + "/api/v4/leads/pipelines";
  var pipes = JSON.parse(UrlFetchApp.fetch(base, { headers: headers }).getContentText())._embedded.pipelines;
  var pid = Number(props.getProperty("AMO_PIPELINE_ID"));
  var pipe = pipes.filter(function (p) { return pid ? p.id == pid : p.is_main; })[0];
  var sts = pipe._embedded.statuses;
  var ex = sts.filter(function (s) { return String(s.name).toUpperCase() == NAME; })[0];
  var id = ex && ex.id;
  if (!id) {
    var work = sts.filter(function (s) { return s.type == 0 && s.id != 142 && s.id != 143; });
    work.sort(function (x, y) { return x.sort - y.sort; });
    var minSort = work.length > 1 ? Math.floor((work[0].sort + work[1].sort) / 2) + 1 : work[0].sort + 1;
    var res = UrlFetchApp.fetch(base + "/" + pipe.id + "/statuses", {
      method: "post", contentType: "application/json", headers: headers, muteHttpExceptions: true,
      payload: JSON.stringify([{ name: NAME, sort: minSort - 1, color: "#98cbff" }])
    });
    if (res.getResponseCode() >= 300) { console.log("Ошибка " + res.getResponseCode() + ": " + res.getContentText().slice(0, 400)); return; }
    id = JSON.parse(res.getContentText())._embedded.statuses[0].id;
  }
  props.setProperty("AMO_STATUS_ID", String(id));
  console.log("Этап «" + NAME + "» в воронке «" + pipe.name + "»: ID " + id + " — сохранён в AMO_STATUS_ID");
}

// ===== Подтверждение записи и напоминания о диагностике =====

/** Ищет запись на листе «Диагностика» по коду. Возвращает { sh, row, r } или null. */
function diagFind_(code) {
  if (!code) return null;
  var sh = book_().getSheetByName(DIAG_SHEET);
  if (!sh || sh.getLastRow() < 2) return null;
  var v = sh.getRange(2, 1, sh.getLastRow() - 1, DIAG_HEAD.length).getValues();
  for (var i = v.length - 1; i >= 0; i--) if (String(v[i][12]) == String(code)) return { sh: sh, row: i + 2, r: v[i] };
  return null;
}

/** «среда, 17.12 в 10:00» / «chorshanba, 17.12, soat 10:00» */
function whenText_(dt, lang) {
  var p = tashParts_(dt);
  return tx_(lang, "wd")[p.wd] + ", " + pad_(p.d) + "." + pad_(p.m + 1) + tx_(lang, "at") + pad_(p.hh) + ":" + pad_(p.mm);
}

/** Сообщение ученику: type = "booked" (сразу после записи), "r24" (за день), "r2" (за 2 часа). */
function sendDiagMsg_(type, uid, lang, slotDate, fmt, code) {
  if (!/^\d+$/.test(String(uid))) return { ok: false };
  lang = lang == "uz" ? "uz" : "ru";
  var p = tashParts_(slotDate), props = PropertiesService.getScriptProperties();
  var online = /онлайн|online/i.test(String(fmt));
  var address = props.getProperty(lang == "uz" ? "DIAG_ADDRESS_UZ" : "DIAG_ADDRESS") || props.getProperty("DIAG_ADDRESS") || "";
  var fmtName = online ? tx_(lang, "fmtOnline") : (fmt ? tx_(lang, "fmtOffline") : "");
  var head = type == "booked" ? tx_(lang, "bookedTitle")
           : type == "r24" ? tx_(lang, "remind24")
           : tx_(lang, "remind2", { time: pad_(p.hh) + ":" + pad_(p.mm) });
  var lines = [head, "", tx_(lang, "when", { when: whenText_(slotDate, lang) })];
  if (fmtName) lines.push(tx_(lang, "fmt", { fmt: fmtName }));
  if (type == "booked") lines.push(tx_(lang, "duration"));
  if (online) lines.push(tx_(lang, "online"));
  else if (address) lines.push(tx_(lang, "address", { address: escapeHtml_(address) }));
  lines.push("", type == "booked" ? tx_(lang, "bookedText") : tx_(lang, "remindAsk"));
  return tg_("sendMessage", {
    chat_id: uid, parse_mode: "HTML", text: lines.join("\n"),
    reply_markup: { inline_keyboard: [[
      { text: tx_(lang, "btnOk"), callback_data: "dg:ok:" + code },
      { text: tx_(lang, "btnMove"), callback_data: "dg:mv:" + code }
    ]]}
  });
}

/** Запускается сам каждые 15 минут: отправляет напоминания за день и за 2 часа.
 *  В очереди только выбираем, кому писать, и помечаем «отправляем». Сами сообщения уходят уже вне очереди,
 *  чтобы запись на диагностику, слова и кабинет не ждали Telegram. */
function diagReminders() {
  var list = [];
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    var sh = book_().getSheetByName(DIAG_SHEET);
    if (!sh || sh.getLastRow() < 2) return;
    diagSheet_(book_());
    var rows = sh.getRange(2, 1, sh.getLastRow() - 1, DIAG_HEAD.length).getValues();
    var now = Date.now(), H = 3600000;
    for (var i = 0; i < rows.length && list.length < 50; i++) {
      var r = rows[i], slot = r[0], uid = String(r[8]).trim(), row = i + 2;
      if (!(slot instanceof Date) || !/^\d+$/.test(uid)) continue;
      if (/отмен|cancel/i.test(String(r[9]))) continue;
      var t = slot.getTime(), left = t - now;
      if (left <= 0 || left > 25 * H) continue;
      var created = r[10] instanceof Date ? r[10].getTime() : 0;
      var lang = r[16] == "uz" || r[16] == "ru" ? r[16] : (botLang_(uid) || (/узб/i.test(String(r[11])) ? "uz" : "ru"));
      var code = String(r[12] || "");
      if (!code) { code = Utilities.getUuid().replace(/-/g, "").slice(0, 12); sh.getRange(row, 13).setValue(code); }
      var type = "";
      // за день: если до диагностики ≤ 24 ч, но > 3 ч, и записались заранее (а не только что)
      if (!r[13] && left <= 24 * H && left > 3 * H && t - created > 20 * H) type = "r24";
      // за 2 часа: если записались больше чем за 3 часа до диагностики
      else if (!r[14] && left <= 2 * H && t - created > 3 * H) type = "r2";
      if (!type) continue;
      var cell = sh.getRange(row, type == "r24" ? 14 : 15);
      cell.setValue("отправляем");   // второй запуск уже не возьмёт эту строку
      list.push({ cell: cell, type: type, uid: uid, lang: lang, slot: slot, fmt: r[3], code: code });
    }
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  list.forEach(function (x) {
    var res = null;
    try { res = sendDiagMsg_(x.type, x.uid, x.lang, x.slot, x.fmt, x.code); } catch (e) { console.error("diagReminders: " + e); }
    x.cell.setValue((res && res.ok ? "✓ " : "не доставлено ") + Utilities.formatDate(new Date(), "Asia/Tashkent", "dd.MM HH:mm"));
  });
}

/** Включает напоминания: запуск diagReminders каждые 15 минут. Повторный запуск не создаёт дублей. */
function setupReminders() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() == "diagReminders") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("diagReminders").timeBased().everyMinutes(15).create();
  console.log("Напоминания о диагностике включены: проверка каждые 15 минут.");
}

/** Кнопки «Приду» / «Перенести» под подтверждением и напоминаниями. Вызывается из bot.gs. */
function handleDiagCallback_(cq) {
  var parts = String(cq.data).split(":"), act = parts[1], code = parts[2];
  var uid = String(cq.from && cq.from.id), chatId = cq.message && cq.message.chat && cq.message.chat.id;
  var lang = botLang_(uid) || detectLang_(cq.from);
  var f, status = "";
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    f = diagFind_(code);
    if (!f || String(f.r[8]) != uid || /отмен|cancel/i.test(String(f.r[9]))) f = null;
    else if (f.r[0] instanceof Date && f.r[0].getTime() < Date.now()) status = "past";
    else {
      status = act == "ok" ? "Подтвердил в боте" : "Отмена — перенос";
      f.sh.getRange(f.row, 10).setValue(status);
      SpreadsheetApp.flush();
    }
  } finally {
    lock.releaseLock();
  }
  if (!f || status == "past") {
    tg_("answerCallbackQuery", { callback_query_id: cq.id, text: tx_(lang, f ? "past" : "gone"), show_alert: true });
    if (chatId) tg_("editMessageReplyMarkup", { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } });
    return;
  }
  tg_("answerCallbackQuery", { callback_query_id: cq.id });
  if (chatId) tg_("editMessageReplyMarkup", { chat_id: chatId, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } });

  var r = f.r, when = r[0] instanceof Date ? slotLabel_(r[0]) : String(r[0]);
  if (act == "ok") {
    tg_("sendMessage", { chat_id: uid, text: tx_(lang, "okReply") });
  } else {
    tg_("sendMessage", { chat_id: uid, text: tx_(lang, "moveReply"),
      reply_markup: { inline_keyboard: [[{ text: tx_(lang, "btnNewTime"), web_app: { url: leadUrl_(lang) } }]] } });
  }

  // Менеджеру в Telegram
  var props = PropertiesService.getScriptProperties(), mchat = props.getProperty("LEADS_CHAT_ID");
  var info = "👤 " + r[1] + "\n📞 " + r[2] + "\n🗓 " + when + (r[7] ? "\n✈️ " + r[7] : "");
  if (mchat) tg_("sendMessage", { chat_id: mchat, text: (act == "ok"
    ? "✅ Подтвердил(а) приход на диагностику\n\n"
    : "🔁 Просит перенести диагностику. Время освобождено, ученику отправлена кнопка выбора нового времени.\n\n") + info });

  // amoCRM: примечание, а при переносе ещё и задача колл-центру
  try {
    var leadId = String(r[15] || "");
    if (leadId) {
      amoCall_("/leads/" + leadId + "/notes", [{ note_type: "common", params: { text: act == "ok"
        ? "Ученик подтвердил в боте, что придёт на диагностику " + when
        : "Ученик нажал в боте «Перенести» диагностику " + when + ". Время освобождено." } }]);
      if (act != "ok") {
        var cc = Number(props.getProperty("AMO_CALLCENTER_USER_ID"));
        var task = { entity_id: Number(leadId), entity_type: "leads", task_type_id: 1,
          complete_till: Math.floor(taskDeadline_("quick", null, new Date()).getTime() / 1000),
          text: "Ученик просит перенести диагностику (" + when + "). Позвонить и подобрать новое время: " + r[1] + ", " + r[2] + "." };
        if (cc) task.responsible_user_id = cc;
        amoCall_("/tasks", [task]);
      }
    }
  } catch (err) {
    console.error("amo callback: " + err);
  }
}

/** Короткий запрос в amoCRM (POST). Ничего не делает, если amoCRM не подключена. */
function amoCall_(path, payload) {
  var props  = PropertiesService.getScriptProperties();
  var domain = String(props.getProperty("AMO_DOMAIN") || "").replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  var token  = props.getProperty("AMO_TOKEN");
  if (!domain || !token) return null;
  var res = UrlFetchApp.fetch("https://" + domain + "/api/v4" + path, {
    method: "post", contentType: "application/json", headers: { Authorization: "Bearer " + token },
    payload: JSON.stringify(payload), muteHttpExceptions: true
  });
  if (res.getResponseCode() >= 300) console.error("amo " + path + ": " + res.getResponseCode() + " " + res.getContentText().slice(0, 300));
  return res;
}

/** Для проверки: присылает ВАМ (по Telegram ID из TEST_UID) пример подтверждения на русском и узбекском.
 *  Впишите свой Telegram ID в «Свойства скрипта» → TEST_UID (узнать: напишите боту @userinfobot). ДЕМО: запись не создаётся. */
function testDiagMessage() {
  var uid = PropertiesService.getScriptProperties().getProperty("TEST_UID");
  if (!uid) { console.log("Добавьте свойство TEST_UID = ваш Telegram ID"); return; }
  var slot = new Date(Date.now() + 26 * 3600000);
  console.log(JSON.stringify(sendDiagMsg_("booked", uid, "ru", slot, "Офлайн", "demo")));
  console.log(JSON.stringify(sendDiagMsg_("r24", uid, "uz", slot, "Онлайн", "demo")));
}
