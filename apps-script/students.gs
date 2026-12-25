/**
 * Вход в Mini App только для студентов: проверка номера телефона по листу «Студенты».
 *
 * КАК ПОДКЛЮЧИТЬ (один раз):
 * 1. В таблице создайте лист «Студенты». В первой строке заголовки, например:
 *      Имя | Телефон
 *    Дальше по одной строке на студента. Телефон можно писать как угодно:
 *    +998 90 123 45 67, 998901234567, 90 123-45-67. Несколько номеров через запятую тоже можно.
 *    Колонки «Telegram ID» и «Вход» скрипт добавит сам.
 * 2. В проекте Apps Script: «+» → «Скрипт» → назовите students → вставьте этот код.
 * 3. В doPost(e), рядом со строкой для заявок, добавьте:
 *      if (body.action == "verify") return handleVerify(body);
 * 4. Нужен BOT_TOKEN в «Свойствах скрипта» (тот же, что для заявок и бота).
 *    Если Mini App открывается из другого бота (@orientenglish_bot) — его токен в APP_BOT_TOKEN.
 * 5. Новое развёртывание.
 *
 * Бывшие ученики (статус «Бывший» на листе «Студенты») тоже входят: доступ к боту у них остаётся.
 * Автообновление (syncStudents в cabinet.gs) никого не удаляет. Закрыть доступ: админ в приложении
 * (Профиль → Админ → «Ученики и учителя») или «закрыт» в колонке «Доступ». Строка при этом остаётся.
 */

var STUDENTS_SHEET = "Студенты";

/* ТОЛЬКО ДЛЯ СВОИХ: true — приложение (книги, слова, упражнения, лига) и команды бота
   работают только у студентов (в том числе «Бывших») и преподавателей.
   Остальным бот и приложение показывают только запись на диагностику и «Позвонить».
   Студент становится «своим», когда один раз подтвердит номер (в боте или в приложении)
   и номер найдётся на листе «Студенты» или «Учителя». Выключить — поставить false. */
var MEMBERS_ONLY = true;

/** Свой ли это человек (студент, бывший студент или преподаватель). Ответ хранится 10 минут. */
function isMember_(uid) {
  uid = String(uid || "");
  if (!uid) return false;
  if (!MEMBERS_ONLY) return true;
  var c = CacheService.getScriptCache(), v = c.get("mb_" + uid);
  if (v) return v == "1";
  var ok = false;
  try { ok = isStudentOrTeacher_(uid); } catch (e) { console.error("isMember: " + e); }   // isStudentOrTeacher_ — в league.gs
  c.put("mb_" + uid, ok ? "1" : "0", 600);
  return ok;
}

/** Вход по номеру: ищет номер в «Учителя», потом в «Студенты», записывает Telegram ID.
    Возвращает { role, name } или null. Общая для приложения и бота. from — имя и username из Telegram.
    О первом входе и о номере, которого нет в базе, узнаёт админ (joinNote_ — activity.gs). */
function loginByPhone_(phone, tgId, from) {
  if (!phone) return null;
  var note = function (o) { if (typeof joinNote_ != "function") return; o.tg = tgId; o.from = from; o.phone = phone; joinNote_(o); };
  var tch = typeof teacherByPhone_ == "function" ? teacherByPhone_(phone, tgId) : null;
  if (tch) { CacheService.getScriptCache().remove("mb_" + tgId); note({ role: "t", was: tch.was, name: tch.name }); return { role: "teacher", name: tch.name }; }
  var sh = studentsSheet_();
  if (!sh) return null;
  var data = sh.getDataRange().getValues();
  var head = data[0].map(function (h) { return String(h).toLowerCase(); });
  var colPhone = findCol_(head, ["телефон", "phone", "номер"]);
  var colName  = findCol_(head, ["имя", "фио", "name", "студент"]);
  if (colPhone < 0) return null;
  var colTg = ensureCol_(sh, data, "Telegram ID");
  var colAt = ensureCol_(sh, data, "Вход");
  for (var r = 1; r < data.length; r++) {
    var phones = String(data[r][colPhone]).split(/[,;\/]/).map(normPhone_);
    if (phones.indexOf(phone) >= 0 && !accessClosed_(data[0], data[r])) {
      if (tgId) {
        sh.getRange(r + 1, colTg + 1).setValue(String(tgId));
        sh.getRange(r + 1, colAt + 1).setValue(new Date());
        CacheService.getScriptCache().remove("mb_" + tgId);
        var val = function (t) { var i = data[0].map(String).indexOf(t); return i < 0 ? "" : String(data[r][i] || "").trim(); };
        note({ role: "s", was: String(data[r][colTg] || "").trim(), name: colName >= 0 ? String(data[r][colName]) : "", teacher: val("Учитель"), time: val("Время"), key: val("amo контакт"), now: val("Сейчас учится") ? 1 : 0 });
      }
      return { role: "student", name: colName >= 0 ? String(data[r][colName]) : "" };
    }
  }
  if (typeof admFindPhone_ != "function" || !admFindPhone_(phone)) note({ role: "" });   // номер есть, но вход закрыт админом — не сообщаем
  return null;
}

function handleVerify(body) {
  var out;
  try { out = verifyStudent_(body); } catch (err) { console.error("verify: " + err); out = { ok: null, reason: "error" }; }
  // Журнал для разбора проблем: только результат и названия полей, без номеров и имён
  if (out.ok !== true) console.log("verify: " + (out.reason || out.ok) + " · поля contact: " + String(body.contact || "").split("&").map(function (x) { return x.split("=")[0]; }).join(",") +
    " · поля init: " + String(body.init || "").split("&").map(function (x) { return x.split("=")[0]; }).join(","));
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function verifyStudent_(body) {
  var token = PropertiesService.getScriptProperties().getProperty("BOT_TOKEN");
  if (!token) return { ok: null, reason: "no_token" };

  var sh = studentsSheet_();
  if (!sh) return { ok: null, reason: "no_sheet" };
  var data = sh.getDataRange().getValues();
  var head = data[0].map(function (h) { return String(h).toLowerCase(); });
  var colPhone = findCol_(head, ["телефон", "phone", "номер"]);
  var colName  = findCol_(head, ["имя", "фио", "name", "студент"]);
  if (colPhone < 0) return { ok: null, reason: "no_phone_column" };
  var colTg = ensureCol_(sh, data, "Telegram ID");
  var colAt = ensureCol_(sh, data, "Вход");

  // 1) Вход по номеру: подписанный Telegram ответ на «Поделиться номером»
  if (body.contact) {
    var c = checkTelegramSignature_(String(body.contact), token);
    if (!c || !c.contact) return { ok: null, reason: "bad_signature" };
    var contact = JSON.parse(c.contact);
    var phone = normPhone_(contact.phone_number);
    var ini = checkTelegramSignature_(String(body.init || ""), token), usr = ini && ini.user ? JSON.parse(ini.user) : {};
    var who = loginByPhone_(phone, contact.user_id, { first_name: contact.first_name, last_name: contact.last_name, username: String(usr.id || "") == String(contact.user_id) ? usr.username : "" });
    if (who) return { ok: true, role: who.role, name: who.name, phone: "+" + phone };
    return { ok: false, reason: "not_found", phone: "+" + phone };
  }

  // 2) Повторная проверка при запуске: по Telegram ID из подписанных данных Mini App
  var init = checkTelegramSignature_(String(body.init || ""), token);
  if (!init || !init.user) return { ok: null, reason: "bad_signature" };
  var uid = String(JSON.parse(init.user).id);
  if (typeof teacherById_ == "function") { var tt = teacherById_(uid); if (tt) return { ok: true, role: "teacher", name: tt.name }; }
  for (var k = 1; k < data.length; k++) {
    if (String(data[k][colTg]) == uid && !accessClosed_(data[0], data[k])) return { ok: true, role: "student", name: colName >= 0 ? String(data[k][colName]) : "" };
  }
  return { ok: false, reason: "not_found" };
}

/** Проверка подписи Telegram (как для initData). Возвращает поля или null. */
function checkTelegramSignature_(raw, token) {
  if (!raw) return null;
  var fields = {}, hash = "";
  raw.split("&").forEach(function (pair) {
    var i = pair.indexOf("="); if (i < 0) return;
    var k = decodeURIComponent(pair.slice(0, i)), v = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, "%20"));
    if (k == "hash") hash = v; else fields[k] = v;
  });
  if (!hash) return null;
  // Telegram считает hash по всем полям, кроме hash (поле signature тоже входит).
  // На всякий случай проверяем оба варианта: с signature и без него.
  // Приложение может открываться из разных ботов: BOT_TOKEN (бот-тренажёр) и APP_BOT_TOKEN (@orientenglish_bot).
  // Подпись верна, если совпала с любым из этих токенов.
  var tokens = [token, PropertiesService.getScriptProperties().getProperty("APP_BOT_TOKEN")].filter(function (t) { return t; });
  function hexOf(keys, secret) {
    var dcs = keys.sort().map(function (k) { return k + "=" + fields[k]; }).join("\n");
    return Utilities.computeHmacSha256Signature(Utilities.newBlob(dcs).getBytes(), secret)
      .map(function (b) { return ("0" + (b & 0xff).toString(16)).slice(-2); }).join("");
  }
  var all = Object.keys(fields), ok = false;
  tokens.forEach(function (t) {
    if (ok) return;
    var secret = Utilities.computeHmacSha256Signature(Utilities.newBlob(t).getBytes(), Utilities.newBlob("WebAppData").getBytes());
    ok = hexOf(all.slice(), secret) == hash || hexOf(all.filter(function (k) { return k != "signature"; }), secret) == hash;
  });
  if (!ok) return null;
  // Подпись действует сутки (раньше 30 дней): украденные данные входа быстро становятся бесполезны
  if (fields.auth_date && Date.now() / 1000 - Number(fields.auth_date) > 86400) return null;
  return fields;
}

/** Номер → только цифры с кодом Узбекистана: 998XXXXXXXXX */
/** Админ закрыл доступ: колонка «Доступ» = «закрыт» (строка остаётся в базе). */
function accessClosed_(head, row) {
  var i = head.map(String).indexOf("Доступ");
  return i >= 0 && String(row[i] || "").trim().toLowerCase() == "закрыт";
}

function normPhone_(p) {
  var d = String(p || "").replace(/\D/g, "");
  if (d.length == 9) d = "998" + d;
  if (d.length == 10 && d.charAt(0) == "8") d = "998" + d.slice(1);
  return d;
}

function studentsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById("1o_NBtHhbU1r1NmKpcDRkcYRNEfMRQmQyqHGPIWt-GSU");
  return ss.getSheetByName(STUDENTS_SHEET);
}
function findCol_(head, names) {
  for (var i = 0; i < head.length; i++) for (var j = 0; j < names.length; j++) if (head[i].indexOf(names[j]) >= 0) return i;
  return -1;
}
function ensureCol_(sh, data, title) {
  var i = data[0].map(String).indexOf(title);
  if (i >= 0) return i;
  i = data[0].length;
  sh.getRange(1, i + 1).setValue(title);
  data[0].push(title);
  for (var r = 1; r < data.length; r++) data[r].push("");
  return i;
}
