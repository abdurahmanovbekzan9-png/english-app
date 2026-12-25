/* ===== Кабинет: студенты из amoCRM, учителя, посещаемость (файл cabinet.gs) =====
 *
 * Что делает:
 *  • syncStudents — копирует действующих студентов из amoCRM на лист «Студенты»:
 *      студент = контакт, у которого есть сделка в воронке «Отдел продаж» на этапах
 *      СТУДЕНТ-часть оплаты, ONLINE студент - часть оплаты, ONLINE студент с полной оплатой,
 *      СТУДЕНТ С ПОЛНОЙ ОПЛАТОЙ (ID этапов ниже, в STUDENT_STAGES).
 *      Учитель, время группы, курс и даты оплаты берутся из раздела «Покупатели».
 *      Запускается сам каждые 3 часа (триггер ставит setupCabinet).
 *      Ученики НИКОГДА не удаляются с листа: кто ушёл из этих этапов, остаётся со статусом
 *      «Бывший» (колонки «Статус» и «Ушёл»). Бывшие сохраняют вход в бота и приложение.
 *      Если ученик вернулся — статус снова «Учится».
 *  • Вход по номеру (students.gs) сверяет номер с листами «Учителя» и «Студенты».
 *  • Учитель в приложении видит свои группы и отмечает «был / не был» → лист «Посещаемость».
 *    Кто в списке группы (решение Бекжана, 23.12.2026, «3 дня», «1а 2а»; 24.12.2026 «а»):
 *      – оплата действует → в списке;
 *      – оплата закончилась → остаётся 3 дня (TEACHER_GRACE) от даты «Оплачено до», учитель видит кнопки
 *        «Продолжает» / «Закончил»; первый вход учителя на это больше не влияет;
 *      – «Продолжает» (лист «Продолжают») или отметка «был» после конца оплаты → ещё 7 дней (TEACHER_CONT)
 *        без вопросов, потом учителя снова спрашивают (и снова 3 дня на ответ);
 *      – «Закончил» → сразу уходит (лист «Закончили»). Вернуть: удалить строку в этом листе,
 *        или ученик вернётся сам, когда в amoCRM появится новая дата оплаты.
 *    Доступ к боту и приложению это НЕ меняет: бывшие ученики пользуются ботом как раньше.
 *  • Студент видит: оплачено до, сколько уроков прошло и осталось, свою посещаемость.
 *
 * Админ (только владелец): Telegram ID в «Свойствах скрипта» → ADMIN_IDS (несколько — через запятую).
 *   Админ переключается «Режим преподавателя / Режим студента» и смотрит группы любого учителя (только просмотр).
 *
 * Лист «Учителя» заполняет администратор: Имя (точно как в списке «Учитель» в amoCRM) и Телефон.
 * Ключи из «Свойств скрипта»: AMO_DOMAIN, AMO_TOKEN, BOT_TOKEN (новых не нужно).
 * Установка: добавить файл → запустить setupCabinet (создаст листы, первый раз скопирует студентов
 * и поставит триггер) → новая версия развертывания.
 */

var CABINET_ACTIONS = ["me", "tgroups", "tmark", "tlesson", "tfin", "tcont", "alist", "aadd", "aaccess", "astud", "amove", "aedit", "afin", "acont", "adel", "aact"];
var SALES_PIPELINE = 8948194;
var STUDENT_STAGES = [72319798, 82180450, 82180454, 142];
var CF = { teacher: 799297, time: 799303, course: 799307, lang: 799301, start: 799299 };   // поля «Покупателей»
var TEACHERS_SHEET = "Учителя", ATT_SHEET = "Посещаемость", LESSONS_SHEET = "Уроки";
var STUDENTS_HEAD = ["Имя", "Телефон", "Этап", "Учитель", "Время", "Курс", "Язык", "Оплачено с", "Оплачено до", "amo контакт", "Telegram ID", "Вход", "Telegram", "Статус", "Ушёл", "Доступ", "Сейчас учится"];
var ACCESS_CLOSED = "закрыт";   // колонка «Доступ»: «закрыт» — человек не входит в бота и приложение (строка остаётся в базе)
var ST_MANUAL = "Вручную";      // ученик добавлен админом в приложении (id «m-…»), а не из amoCRM
var ST_ACTIVE = "Учится", ST_FORMER = "Бывший";
var TEACHER_GRACE = 3;       // дней: ученик с закончившейся оплатой ждёт ответа учителя «Продолжает / Закончил»
var TEACHER_CONT = 7;        // дней: после «Продолжает» или «был» ученик в списке без вопросов
var CONT_SHEET = "Продолжают";
var FIN_SHEET = "Закончили";
var TEACHER_DAYS_AHEAD = 2;  // тему можно записать на следующий урок: завтра (в субботу — на понедельник). Отметить «был / не был» — только сегодня и за прошлые дни
// Длительность урока (часы): группа 2, онлайн 1, индив 1 (индив учитель может поменять на 2 в приложении)
var LESSON_HOURS = { group: 2, online: 1, indiv: 1 };

/** Запустить один раз. */
function setupCabinet() {
  teachersSheet_(); attSheet_(); lessonsSheet_();
  syncStudents();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() == "syncStudents") ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("syncStudents").timeBased().everyHours(3).create();
  console.log("Готово: листы «Студенты», «Учителя», «Посещаемость», автообновление каждые 3 часа");
}

/* ---------- amoCRM ---------- */
function amoBase_() {
  var p = PropertiesService.getScriptProperties();
  var dom = String(p.getProperty("AMO_DOMAIN") || "").replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return { url: "https://" + dom + "/api/v4/", h: { Authorization: "Bearer " + p.getProperty("AMO_TOKEN") } };
}
/** Несколько запросов пачками по 5 в секунду (лимит amoCRM — 7 в секунду). */
function amoGetAll_(paths) {
  var b = amoBase_(), out = [];
  for (var i = 0; i < paths.length; i += 5) {
    var reqs = paths.slice(i, i + 5).map(function (p) { return { url: b.url + p, headers: b.h, muteHttpExceptions: true }; });
    UrlFetchApp.fetchAll(reqs).forEach(function (r) {
      var c = r.getResponseCode();
      if (c == 204) out.push(null);
      else if (c >= 300) throw new Error("amoCRM " + c + ": " + r.getContentText().slice(0, 200));
      else out.push(JSON.parse(r.getContentText()));
    });
    if (i + 5 < paths.length) Utilities.sleep(1100);
  }
  return out;
}
/** Все страницы списка (по 250). */
function amoPages_(path, key) {
  var all = [], page = 1;
  while (page < 200) {
    var batch = amoGetAll_([1, 2, 3, 4, 5].map(function (k) { return path + (path.indexOf("?") < 0 ? "?" : "&") + "limit=250&page=" + (page + k - 1); }));
    var stop = false;
    batch.forEach(function (j) { var arr = j && j._embedded ? j._embedded[key] : []; all = all.concat(arr); if (arr.length < 250) stop = true; });
    if (stop) break;
    page += 5;
  }
  return all;
}
function fv_(o, id) { var v = (o.custom_fields_values || []).filter(function (x) { return x.field_id == id; })[0]; return v && v.values[0] ? v.values[0].value : ""; }
function d_(t) { return t ? Utilities.formatDate(new Date(t * 1000), "Asia/Tashkent", "yyyy-MM-dd") : ""; }

/** Копирует действующих студентов из amoCRM на лист «Студенты». Сохраняет Telegram ID тех, кто уже входил.
 *  Никого не удаляет: кого больше нет в amoCRM на этапах студентов, остаётся на листе со статусом «Бывший». */
function syncStudents() {
  var t0 = Date.now();
  var f = STUDENT_STAGES.map(function (s, i) { return "filter[statuses][" + i + "][pipeline_id]=" + SALES_PIPELINE + "&filter[statuses][" + i + "][status_id]=" + s; }).join("&");
  var STAGE_N = { 72319798: "Часть оплаты", 82180450: "Online, часть оплаты", 82180454: "Online, полная оплата", 142: "Полная оплата" };
  var leads = amoPages_("leads?with=contacts&" + f, "leads");
  var stu = {};   // id контакта → этап
  leads.forEach(function (l) { ((l._embedded && l._embedded.contacts) || []).forEach(function (c) { if (!stu[c.id] || l.status_id != 142) stu[c.id] = STAGE_N[l.status_id] || ""; }); });
  var ids = Object.keys(stu);

  // Телефоны и имена
  var paths = [];
  for (var i = 0; i < ids.length; i += 50) paths.push("contacts?limit=50&" + ids.slice(i, i + 50).map(function (id) { return "filter[id][]=" + id; }).join("&"));
  var cont = {};
  amoGetAll_(paths).forEach(function (j) {
    ((j && j._embedded && j._embedded.contacts) || []).forEach(function (c) {
      var ph = (c.custom_fields_values || []).filter(function (x) { return x.field_code == "PHONE"; })
        .map(function (x) { return x.values.map(function (v) { return normPhone_(v.value); }).join(", "); }).join(", ");   // normPhone_ — из students.gs
      var tgl = (c.custom_fields_values || []).filter(function (x) { return /telegram/i.test(x.field_name || ""); })
        .map(function (x) { return x.values[0] ? tgLogin_(x.values[0].value) : ""; }).filter(Boolean)[0] || "";
      cont[c.id] = { name: c.name || ((c.first_name || "") + " " + (c.last_name || "")).trim(), phone: ph, tg: tgl };
    });
  });

  // Покупатели: учитель, время, курс, оплата (берём самого свежего по дате следующей оплаты)
  var cust = {};
  amoPages_("customers?with=contacts", "customers").forEach(function (c) {
    ((c._embedded && c._embedded.contacts) || []).forEach(function (k) {
      if (!cust[k.id] || (c.next_date || 0) > (cust[k.id].next_date || 0)) cust[k.id] = c;
    });
  });

  // Сохраняем Telegram ID и время входа из старого листа (по телефону)
  // Лист переписываем под замком, чтобы не потерять ученика, которого админ добавляет в эту же минуту
  var lock = LockService.getScriptLock(); lock.waitLock(60000);
  try {
  var sh = studentsSheetForSync_(), old = {}, oldId = {}, acc = {}, data = sh.getDataRange().getValues();
  for (var r = 1; r < data.length; r++) {
    if (data[r][10] && String(data[r][9]).trim()) oldId[String(data[r][9]).trim()] = [data[r][10], data[r][11]];   // номер мог исправить админ: ищем и по id
    if (data[r][10]) String(data[r][1]).split(/,\s*/).forEach(function (p) { if (p) old[p] = [data[r][10], data[r][11]]; });
    if (String(data[r][15]).trim() == ACCESS_CLOSED) { acc[String(data[r][9])] = 1; String(data[r][1]).split(/,\s*/).forEach(function (p) { if (p) acc["ph" + p] = 1; }); }
  }
  var W = STUDENTS_HEAD.length, prev = data.slice(1).filter(function (x) { return String(x[0]).trim() || String(x[1]).trim(); })
    .map(function (x) { x = x.slice(0, W); while (x.length < W) x.push(""); return x; });
  // Защита: если amoCRM вдруг вернул пустой список, ничего не трогаем
  if (!ids.length && prev.length) throw new Error("amoCRM вернул 0 студентов — лист «Студенты» не изменён");

  var rows = ids.map(function (id) {
    var c = cont[id] || { name: "", phone: "", tg: "" }, cu = cust[id], to = cu ? d_(cu.next_date) : "", from = "";
    if (to) { var x = new Date(to + "T00:00:00Z"); x.setUTCMonth(x.getUTCMonth() - 1); from = Utilities.formatDate(x, "UTC", "yyyy-MM-dd"); }
    var keep = c.phone.split(/,\s*/).map(function (p) { return old[p]; }).filter(Boolean)[0] || oldId[String(id)] || ["", ""];
    return [cell_(c.name), c.phone, stu[id], cu ? fv_(cu, CF.teacher) : "", cu ? fv_(cu, CF.time) : "", cu ? fv_(cu, CF.course) : "", cu ? fv_(cu, CF.lang) : "",
            from, to, id, keep[0], keep[1], c.tg, ST_ACTIVE, "",
            acc[id] || c.phone.split(/,\s*/).some(function (p) { return acc["ph" + p]; }) ? ACCESS_CLOSED : ""];
  }).filter(function (r) { return r[1]; });
  var activeN = rows.length;

  // Бывшие: все прежние строки, которых нет среди действующих, остаются со статусом «Бывший»
  var seen = {}, today = today_(), amoPh = {};
  rows.forEach(function (x) { seen[String(x[9])] = 1; String(x[1]).split(/,\s*/).forEach(function (p) { if (p) amoPh[p] = x; }); });
  prev.forEach(function (x) {
    var id = String(x[9]).trim(), manual = !id || /^m-/.test(id);
    if (id && seen[id]) return;   // ученик снова (или всё ещё) учится — строка уже обновлена из amoCRM
    // Добавлен вручную, а теперь появился в amoCRM с тем же номером — остаётся строка из amoCRM (Telegram ID и доступ переносятся по номеру)
    var hit = manual && String(x[1]).split(/,\s*/).map(function (p) { return p && amoPh[p]; }).filter(Boolean)[0];
    if (hit) { adoptManual_(x, hit); return; }   // группа и отметки — admin.gs
    if (!manual) { seen[id] = 1; x[13] = ST_FORMER; x[14] = x[14] ? sdate_(x[14]) : today; }
    else if (!String(x[13]).trim()) x[13] = ST_MANUAL;   // строка, добавленная руками без amo контакта, тоже остаётся
    x = x.map(function (v, i) { return (i == 7 || i == 8 || i == 14) ? sdate_(v) : (v instanceof Date ? v : String(v)); });
    rows.push(x);
  });
  applyEdits_(rows.slice(0, activeN));   // правки админа поверх данных amoCRM (admin.gs)
  var formerN = rows.length - activeN;
  // «Сейчас учится»: то же правило, что в группах учителя (оплата действует или закончилась ≤ 3 дней назад / продлена).
  // Колонка «Статус» = только этап в amoCRM («Учится» там у всех, кто когда-либо был студентом), поэтому смотреть надо сюда.
  var nowN = markNow_(rows);
  rows.sort(function (a, b) { return (a[16] ? 0 : 1) - (b[16] ? 0 : 1) || (a[13] == ST_ACTIVE ? 0 : 1) - (b[13] == ST_ACTIVE ? 0 : 1) || String(a[3]).localeCompare(String(b[3])) || String(a[4]).localeCompare(String(b[4])) || String(a[0]).localeCompare(String(b[0])); });

  // Сначала записываем новый список, потом стираем только лишние строки ниже (если были дубли)
  sh.getRange(1, 1, 1, W).setValues([STUDENTS_HEAD]).setFontWeight("bold");
  if (rows.length) sh.getRange(2, 1, rows.length, W).setNumberFormat("@").setValues(rows);
  var extra = sh.getLastRow() - rows.length - 1;
  if (extra > 0) sh.getRange(rows.length + 2, 1, extra, W).clearContent();
  } finally { lock.releaseLock(); }
  PropertiesService.getScriptProperties().setProperty("STUDENTS_SYNC", new Date().toISOString() + " · " + activeN + " (бывших " + formerN + ", сейчас учатся " + nowN + ")");
  console.log("Студентов: " + activeN + ", бывших: " + formerN + " (сделок " + leads.length + ", с учителем " + rows.filter(function (r) { return r[13] == ST_ACTIVE && r[3]; }).length + "), " + Math.round((Date.now() - t0) / 1000) + " сек");
}

/** Telegram логин из amoCRM: «@name», «name» или ссылка t.me/name → name */
function tgLogin_(v) {
  var m = String(v || "").trim().match(/(?:t\.me\/|@)?([A-Za-z][A-Za-z0-9_]{4,31})$/);
  return m ? m[1] : "";
}

/** Лист «Студенты». Если там старый список без колонки «amo контакт» — он сохраняется как «Студенты (старый)». */
function studentsSheetForSync_() {
  var ss = book_(), sh = ss.getSheetByName(STUDENTS_SHEET);   // STUDENTS_SHEET — из students.gs
  if (sh && sh.getLastColumn() > 0 && sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].indexOf("amo контакт") < 0) {
    sh.setName(STUDENTS_SHEET + " (старый) " + Utilities.formatDate(new Date(), "Asia/Tashkent", "dd.MM"));
    sh = null;
  }
  if (!sh) { sh = ss.insertSheet(STUDENTS_SHEET); sh.appendRow(STUDENTS_HEAD); sh.setFrozenRows(1); sh.getRange(1, 1, 1, STUDENTS_HEAD.length).setFontWeight("bold"); }
  return sh;
}
function teachersSheet_() {
  var sh = mkSheet_(TEACHERS_SHEET, ["Имя (как в amoCRM)", "Телефон", "Telegram ID", "Вход", "Доступ", "Первый вход"]);
  if (sh.getLastColumn() < 6 || sh.getRange(1, 6).getValue() != "Первый вход") sh.getRange(1, 6).setValue("Первый вход").setFontWeight("bold");
  return sh;
}
/** Лист «Закончили»: учитель нажал «Закончил». Строку можно удалить, чтобы вернуть ученика в группу. */
function contSheet_() { return mkSheet_(CONT_SHEET, ["amo контакт", "Ученик", "Учитель", "Время группы", "Оплачено до (на тот день)", "Дата", "Отметил (Telegram ID)"]); }
function finSheet_() { return mkSheet_(FIN_SHEET, ["amo контакт", "Ученик", "Учитель", "Время группы", "Оплачено до (на тот день)", "Когда", "Отметил (Telegram ID)"]); }
/** Доступ закрыт админом (колонка «Доступ» = «закрыт»). */
function closed_(v) { return String(v || "").trim().toLowerCase() == ACCESS_CLOSED; }   // mkSheet_ — из league.gs
function lessonsSheet_() { return mkSheet_(LESSONS_SHEET, ["Дата урока", "Учитель", "Время группы", "Тип", "Часов", "Тема", "Изменил (Telegram ID)", "Когда"]); }
function attSheet_() { return mkSheet_(ATT_SHEET, ["Дата урока", "Время группы", "Учитель", "amo контакт", "Ученик", "Был", "Отметил (Telegram ID)", "Когда отмечено"]); }
/**
 * Строки листов «Уроки» и «Посещаемость» (без заголовка). Google Таблица сама превращает «19:00» в формат времени,
 * и сравнение со временем группы не срабатывает — поэтому такие ячейки возвращаем текстом «19:00».
 */
function lessonRows_() { return timeRows_(lessonsSheet_(), 2).slice(1); }
function attRows_() { return timeRows_(attSheet_(), 1).slice(1); }
function timeRows_(sh, c) {
  var rg = sh.getDataRange(), v = rg.getValues(), txt = null;
  v.forEach(function (r, i) {
    if (!(r[c] instanceof Date)) return;
    txt = txt || rg.getDisplayValues();
    var m = String(txt[i][c]).match(/(\d{1,2}):(\d\d)/);
    r[c] = m ? pad_(Number(m[1])) + ":" + m[2] : String(txt[i][c]);
  });
  return v;
}

/* ---------- Демо-группа (для проверки, к amoCRM не относится) ---------- */
var DEMO_SHEET = "Демо-группа";
function demoSheet_() { return mkSheet_(DEMO_SHEET, ["Учитель (как в листе «Учителя»)", "Время", "Ученик", "ID"]); }
/** Строки демо-группы в том же виде, что и лист «Студенты». */
function demoRows_() {
  var sh = book_().getSheetByName(DEMO_SHEET);
  if (!sh) return [];
  return sh.getDataRange().getValues().slice(1).filter(function (r) { return r[0] && r[2]; }).map(function (r, i) {
    return [String(r[2]), "", "ДЕМО", String(r[0]), String(r[1]), "", "", "", "", String(r[3] || "demo-" + (i + 1)), "", "", ""];
  });
}
/** Один раз: заполняет «Учителя» работающими преподавателями (без телефонов) и создаёт демо-группу для Bekjan. */
function setupDemo() {
  var names = ["Adkham", "Mushtari", "Shokhnazar", "Feruza Nazarova", "Reyana", "Nafisa", "Saida", "Bekjan", "Mahmuda", "Omina", "Dilfuza",
               "Azizbek", "Sabrina K", "Mukhlisa new", "Gulayim", "Yana", "Aisha", "Islomjon", "Esfir", "Madina", "Xulkar", "Namozbek"];
  var t = teachersSheet_(), have = t.getDataRange().getValues().slice(1).map(function (r) { return String(r[0]).trim(); });
  names.filter(function (n) { return have.indexOf(n) < 0; }).forEach(function (n) { t.appendRow([n, "", "", ""]); });
  var d = demoSheet_();
  if (d.getLastRow() < 2) [["Bekjan", "ДЕМО 10:00", "Азиз Каримов (ДЕМО)", "demo-1"], ["Bekjan", "ДЕМО 10:00", "Дилноза Рахимова (ДЕМО)", "demo-2"],
    ["Bekjan", "ДЕМО 10:00", "Малика Султанова (ДЕМО)", "demo-3"], ["Bekjan", "ДЕМО 18:00", "Тимур Хасанов (ДЕМО)", "demo-4"], ["Bekjan", "ДЕМО 18:00", "Нодира Юсупова (ДЕМО)", "demo-5"]]
    .forEach(function (r) { d.appendRow(r); });
  console.log("Готово: «Учителя» — " + names.length + " имён (телефоны впишите сами), «Демо-группа» — 5 вымышленных учеников у Bekjan");
}

/** Учитель по номеру телефона (для входа). Записывает Telegram ID. */
function teacherByPhone_(phone, tgId) {
  var sh = teachersSheet_(), data = sh.getDataRange().getValues();
  for (var r = 1; r < data.length; r++) {
    var phones = String(data[r][1]).split(/[,;\/]/).map(normPhone_);
    if (phone && String(data[r][0]).trim() && phones.indexOf(phone) >= 0 && !closed_(data[r][4])) {
      var was = String(data[r][2] || "").trim();   // прежний Telegram ID: пусто — первый вход
      if (tgId) sh.getRange(r + 1, 3, 1, 2).setValues([[String(tgId), new Date()]]);
      if (!sdate_(data[r][5])) sh.getRange(r + 1, 6).setNumberFormat("@").setValue(today_());
      return { name: String(data[r][0]).trim(), was: was };
    }
  }
  return null;
}
/** Админ: Telegram ID из свойства скрипта ADMIN_IDS (через запятую). */
function isAdmin_(uid) {
  var ids = String(PropertiesService.getScriptProperties().getProperty("ADMIN_IDS") || "").split(/[,;\s]+/).filter(String);
  return !!uid && ids.indexOf(String(uid)) >= 0;
}
/** Имена всех учителей с листа «Учителя» (для админа). */
function teacherNames_() {
  return teachersSheet_().getDataRange().getValues().slice(1).map(function (r) { return String(r[0]).trim(); }).filter(String);
}
function teacherById_(uid) {
  var data = teachersSheet_().getDataRange().getValues();
  for (var r = 1; r < data.length; r++) if (String(data[r][2]) == String(uid) && String(data[r][0]).trim() && !closed_(data[r][4])) return { name: String(data[r][0]).trim(), row: r + 1, start: sdate_(data[r][5]) };
  return null;
}
/** Первый вход учителя (дата). Если пусто — сегодня; при save записывает в лист (учитель зашёл сам). */
function teacherStart_(t, save) {
  if (t.start) return t.start;
  if (t.row == null) {   // админ смотрит чужие группы: ищем по имени
    var data = teachersSheet_().getDataRange().getValues();
    for (var r = 1; r < data.length; r++) if (String(data[r][0]).trim().toLowerCase() == t.name.toLowerCase()) return sdate_(data[r][5]) || today_();
    return today_();
  }
  t.start = today_();
  if (save) teachersSheet_().getRange(t.row, 6).setNumberFormat("@").setValue(t.start);
  return t.start;
}

/* ---------- Запросы из приложения ---------- */
function handleCabinet(d) {
  var out;
  try {
    var u = leagueUser_(d.init);   // проверка подписи Telegram — из league.gs
    if (!u) out = { ok: false, reason: "no_telegram" };
    else if (d.action == "me") out = cabMe_(u);
    else if (d.action == "tgroups") out = cabGroups_(u, d);
    else if (d.action == "tmark") out = cabMark_(u, d);
    else if (d.action == "tlesson") out = cabLesson_(u, d);
    else if (d.action == "tfin" || d.action == "tcont") out = cabFinish_(u, d, d.action == "tcont");
    else if (d.action.charAt(0) == "a") out = isAdmin_(u.id) ? admAction_(u, d) : { ok: false, reason: "not_admin" };
    else out = { ok: false, reason: "action" };
  } catch (err) { console.error("cabinet: " + err); if (typeof noteError_ == "function") noteError_("кабинет", err); out = { ok: false, reason: "error" }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function today_() { return Utilities.formatDate(new Date(), "Asia/Tashkent", "yyyy-MM-dd"); }
function sdate_(v) { return v instanceof Date ? Utilities.formatDate(v, "Asia/Tashkent", "yyyy-MM-dd") : String(v || "").trim(); }
/** Сколько учебных дней (пн–сб) с a по b включительно. */
function lessonDays_(a, b) {
  if (!a || !b || a > b) return 0;
  var n = 0, x = new Date(a + "T00:00:00Z"), end = new Date(b + "T00:00:00Z");
  while (x <= end) { if (x.getUTCDay() != 0) n++; x.setUTCDate(x.getUTCDate() + 1); }
  return n;
}
function addDays_(s, k) { var x = new Date(s + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + k); return Utilities.formatDate(x, "UTC", "yyyy-MM-dd"); }

function cabMe_(u) {
  var sh = book_().getSheetByName(STUDENTS_SHEET);
  var data = sh ? sh.getDataRange().getValues() : [], row = null;
  for (var r = 1; r < data.length; r++) if (String(data[r][10]) == u.id && !closed_(data[r][15])) { row = data[r]; break; }
  var t = teacherById_(u.id), adm = isAdmin_(u.id) ? { admin: 1, teachers: teacherNames_() } : {};
  return Object.assign({ ok: true, teacher: t ? t.name : "", student: row ? studentView_(row) : null }, adm);
}

/** Экран «Мои занятия»: оплата, уроки и посещаемость по строке листа «Студенты». */
function studentView_(row) {
  var from = sdate_(row[7]), to = sdate_(row[8]), today = today_(), cid = String(row[9]);
  var att = attRows_().filter(function (a) { return String(a[3]) == cid; })
    .map(function (a) { return { d: sdate_(a[0]), ok: Number(a[5]) ? 1 : 0 }; });
  var inP = att.filter(function (a) { return from && a.d >= from && a.d < to; });
  var last = to ? addDays_(to, -1) : "";
  // Тема последнего урока группы: приложение даёт по ней 5 предложений (lastLesson_ — в daily.gs)
  var les = typeof lastLesson_ == "function" ? lastLesson_(row, lessonRows_(), attRows_()) : null;
  return {
    lesson: les,
    former: String(row[13]) == ST_FORMER ? 1 : 0, name: String(row[0]), teach: String(row[3]), time: String(row[4]), course: String(row[5]), from: from, to: to,
    total: lessonDays_(from, last), passed: lessonDays_(from, today < last ? today : last), left: lessonDays_(today > from ? addDays_(today, 1) : from, last),
    came: inP.filter(function (a) { return a.ok; }).length, missed: inP.filter(function (a) { return !a.ok; }).length,
    recent: att.sort(function (a, b) { return a.d < b.d ? 1 : -1; }).slice(0, 12) };
}

/** Тип урока: онлайн (этап amoCRM «Online…» или слово «онлайн» во времени), индив (1 ученик), иначе группа. */
function lessonType_(time, list) {
  if (/online|онлайн/i.test(time) || list.some(function (x) { return /online/i.test(x.stage); })) return "online";
  return list.length == 1 ? "indiv" : "group";
}
/** Начало урока «06:00» из поля «Время» и конец по длительности. */
function lessonRange_(time, hours) {
  var m = String(time).match(/(\d{1,2})[:.](\d\d)/);
  if (!m) return "";
  var st = Number(m[1]) * 60 + Number(m[2]), en = (st + hours * 60) % 1440, f = function (x) { return ("0" + Math.floor(x / 60)).slice(-2) + ":" + ("0" + x % 60).slice(-2); };
  return f(st) + "–" + f(en);
}
/** Последнее подтверждение, что ученик учится: отметка «был» или кнопка «Продолжает». { id: "ГГГГ-ММ-ДД" }. */
function lastCame_() {
  var last = {}, put = function (id, d0) { if (d0 && (!last[id] || d0 > last[id])) last[id] = d0; };
  attRows_().forEach(function (a) { if (Number(a[5])) put(String(a[3]), sdate_(a[0])); });
  contSheet_().getDataRange().getValues().slice(1).forEach(function (a) { put(String(a[0]), sdate_(a[5])); });
  return last;
}
/** «Закончил» по учителю: { id: оплачено до на тот день }. */
function finished_(t) {
  var f = {};
  finSheet_().getDataRange().getValues().slice(1).forEach(function (r) {
    if (String(r[2]).trim().toLowerCase() == t.name.toLowerCase()) f[String(r[0])] = sdate_(r[4]);
  });
  return f;
}
/**
 * Показывать ли ученика в группе. Возвращает null (не показывать), 0 (оплачен / без даты),
 * 1 (оплата закончилась: спросить учителя «Продолжает / Закончил») или 2 (продолжает, оплаты в amoCRM ещё нет).
 * to — оплачено до, came — последний «был» или «Продолжает», start — не используется (оставлен для совместимости),
 * fin — оплачено до на день «Закончил» (или undefined).
 */
function inGroup_(to, came, start, fin, today) {
  if (fin !== undefined && !(to && to > fin)) return null;   // закончил; вернётся, если в amoCRM новая дата оплаты
  if (!to || to >= today) return 0;
  var conf = came && came >= to ? addDays_(came, TEACHER_CONT) : "";   // «был» / «Продолжает» после конца оплаты
  if (conf && conf > today) return 2;
  var keep = to;
  if (conf > keep) keep = conf;
  return keep >= addDays_(today, -TEACHER_GRACE) ? 1 : null;
}
/** То же по строке листа «Студенты». Одно правило для групп учителя и для списка админа. fin — «Закончил» этого учителя. */
function rowInGroup_(r, came, start, fin, today) {
  var id = String(r[9]), to = sdate_(r[8]);
  if (String(r[13]) == ST_FORMER && !to) return null;   // бывший без даты оплаты — не показываем
  return inGroup_(to, came[id], start, fin[id], today);
}
/** Заполняет колонку «Сейчас учится» (индекс 16): «да», «проверить оплату» или пусто. Возвращает, сколько учится. */
function markNow_(rows) {
  var today = today_(), came = lastCame_(), fin = {}, n = 0, low = function (v) { return String(v || "").trim().toLowerCase(); };
  finSheet_().getDataRange().getValues().slice(1).forEach(function (r) { var k = low(r[2]); (fin[k] = fin[k] || {})[String(r[0])] = sdate_(r[4]); });
  rows.forEach(function (r) {
    var tk = low(r[3]), chk = rowInGroup_(r, came, null, fin[tk] || {}, today);
    if (!tk && !sdate_(r[8])) chk = null;   // без учителя и без даты оплаты — прошлые ученики (как в списке админа)
    r[16] = chk === null ? "" : chk ? "проверить оплату" : "да";
    if (chk !== null) n++;
  });
  return n;
}
/** Строки учителя (лист «Студенты»), сгруппированные по времени. Демо-группа больше не показывается (24.12.2026: ДЕМО-ученики выглядели как лишние). */
function teacherGroups_(t, start) {
  var today = today_(), came = lastCame_(), fin = finished_(t);
  if (start == null) start = teacherStart_(t, false);
  var sh = book_().getSheetByName(STUDENTS_SHEET), data = (sh ? sh.getDataRange().getValues().slice(1) : []);
  var g = {};
  data.forEach(function (r) {
    if (String(r[3]).trim().toLowerCase() != t.name.toLowerCase()) return;
    var id = String(r[9]), to = sdate_(r[8]), chk = rowInGroup_(r, came, start, fin, today);
    if (chk === null) return;
    var k = String(r[4] || "—");
    (g[k] = g[k] || []).push({ id: id, n: String(r[0]), to: to, chk: chk, stage: String(r[2]),
      ph: String(r[1]).split(/,\s*/)[0] || "", tg: String(r[12] || "") });
  });
  return g;
}

/** Группы учителя (учитель + время) на выбранную дату: тип, время, тема, ученики с отметками. */
function cabGroups_(u, d) {
  var t = teacherById_(u.id), view = 0;
  // Админ может посмотреть группы другого учителя (только просмотр: отметки и темы сохраняет сам учитель)
  if (d.as && isAdmin_(u.id)) {
    var nm = String(d.as).trim().toLowerCase(), hit = teacherNames_().filter(function (x) { return x.toLowerCase() == nm; })[0];
    if (!hit) return { ok: false, reason: "no_teacher" };
    if (!t || t.name.toLowerCase() != nm) { t = { name: hit }; view = 1; }
  }
  if (!t) return { ok: false, reason: "not_teacher" };
  var isD = function (x) { return /^\d{4}-\d\d-\d\d$/.test(String(x || "")); }, date = isD(d.date) ? String(d.date) : today_();
  var g = teacherGroups_(t, view ? null : teacherStart_(t, true)), att = attRows_(), les = lessonRows_(), days = {};
  // days — сразу несколько дат (вчера, сегодня, завтра): приложение переключает их без ожидания
  [date].concat(Array.isArray(d.days) ? d.days.filter(isD).slice(0, 3).map(String) : []).forEach(function (x) { if (!days[x]) days[x] = dayGroups_(t, g, x, att, les); });
  return { ok: true, teacher: t.name, view: view, date: date, groups: days[date], days: days, sync: PropertiesService.getScriptProperties().getProperty("STUDENTS_SYNC") || "" };
}
/** Записать урок (одна строка на дату, учителя и время). topic = null — тему не трогаем. Возвращает тему. */
function saveLesson_(tname, date, time, type, h, topic, uid) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = lessonsSheet_(), all = lessonRows_(), hit = [];
    all.forEach(function (r, i) { if (sdate_(r[0]) == date && String(r[2]).trim() == time && low_(r[1]) == low_(tname)) hit.push(i); });
    if (topic == null) topic = hit.length ? String(all[hit[hit.length - 1]][5] || "") : "";
    for (var i = hit.length - 1; i > 0; i--) sh.deleteRow(hit[i] + 2);   // раньше из-за формата времени могли появиться повторы
    var row = hit.length ? hit[0] + 2 : sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, 6).setNumberFormat("@");
    sh.getRange(row, 1, 1, 8).setValues([[date, tname, time, type, h, cell_(topic, 150), uid, new Date()]]);
    return topic;
  } finally { lock.releaseLock(); }
}
/** Группы учителя на одну дату: ученики, отметки, тема, темы прошлых уроков. g — teacherGroups_, att и lessons — строки листов. */
function dayGroups_(t, g, date, att, lessons) {
  var me = low_(t.name), marks = {}, was = {}, les = {}, lists = {}, past = date < today_();
  att.forEach(function (a) {
    if (sdate_(a[0]) != date) return;
    var id = String(a[3]), k = String(a[1]).trim();
    marks[id] = Number(a[5]) ? 1 : 0;
    was[id] = { mine: low_(a[2]) == me, k: k, n: String(a[4]) };
  });
  Object.keys(g).forEach(function (k) { lists[k] = g[k].slice(); });
  // Прошедший день показываем таким, каким он был: ученика с тех пор могли перевести в другую группу (admin.gs)
  if (past) {
    Object.keys(lists).forEach(function (k) { lists[k] = lists[k].filter(function (x) { var w = was[x.id]; return !w || !w.k || w.mine && w.k == k; }); });
    Object.keys(was).forEach(function (id) {
      var w = was[id]; if (!w.mine || !w.k) return;
      var l = lists[w.k] = lists[w.k] || [];
      if (!l.some(function (x) { return x.id == id; })) l.push({ id: id, n: w.n, to: "", chk: 0, stage: "", ph: "", tg: "", was: 1 });
    });
  }
  // Уроки учителя: тема на эту дату, темы прошлых уроков (новые первыми), выбранная длительность
  lessons.forEach(function (r) {
    if (low_(r[1]) != me) return;
    var k = String(r[2]).trim(), d0 = sdate_(r[0]), x = les[k] = les[k] || { old: [] }, tp = String(r[5] || "").trim();
    if (d0 == date) { x.topic = tp; if (Number(r[4])) x.h = Number(r[4]); }
    if (d0 < date && tp) x.old.push([d0, tp]);
    if (Number(r[4]) && (!x.hD || d0 > x.hD)) { x.hD = d0; x.lastH = Number(r[4]); }
  });
  return Object.keys(lists).filter(function (k) { return lists[k].length; }).map(function (k) {
    var list = lists[k].sort(function (a, b) { return a.n.localeCompare(b.n); }), type = lessonType_(k, list), x = les[k] || { old: [] };
    var h = type == "indiv" ? (x.h || x.lastH || LESSON_HOURS.indiv) : LESSON_HOURS[type];
    var prevs = x.old.sort(function (a, b) { return a[0] < b[0] ? 1 : -1; }).slice(0, 8).map(function (o) { return o[1]; });
    return { time: k, type: type, h: h, range: lessonRange_(k, h), demo: /ДЕМО/.test(k) ? 1 : 0, topic: x.topic || "", prev: prevs[0] || "", prevs: prevs,
      list: list.map(function (s) { return { id: s.id, n: s.n, to: s.to, chk: s.chk, ph: s.ph, tg: s.tg, m: marks[s.id], was: s.was }; }) };
  }).sort(function (a, b) { return (a.range || a.time).localeCompare(b.range || b.time); });
}

/** Тема урока и длительность (для индива) на дату. Одна строка на дату + учителя + время группы. */
function cabLesson_(u, d) {
  var t = teacherById_(u.id);
  if (!t) return { ok: false, reason: "not_teacher" };
  var date = String(d.date || ""), today = today_(), time = String(d.time || "");
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || date > addDays_(today, TEACHER_DAYS_AHEAD) || date < addDays_(today, -14)) return { ok: false, reason: "date" };
  var g = teacherGroups_(t), list = g[time] || date < today && (dayGroups_(t, g, date, attRows_(), lessonRows_()).filter(function (x) { return x.time == time; })[0] || {}).list;
  if (!list) return { ok: false, reason: "group" };   // только свои группы
  var type = lessonType_(time, list), topic = String(d.topic == null ? "" : d.topic).replace(/\s+/g, " ").trim().slice(0, 150);
  var h = type == "indiv" ? (Number(d.h) == 2 ? 2 : 1) : LESSON_HOURS[type];
  topic = saveLesson_(t.name, date, time, type, h, d.topic == null ? null : topic, u.id);
  return { ok: true, topic: topic, h: h, range: lessonRange_(time, h) };
}

/** Сохраняет отметки: marks = { "id контакта": 1 | 0 }. Повторная отметка за ту же дату заменяет старую. */
function cabMark_(u, d) {
  var t = teacherById_(u.id);
  if (!t) return { ok: false, reason: "not_teacher" };
  var date = String(d.date || ""), today = today_();
  if (date > today) return { ok: false, reason: "future" };   // урока ещё не было
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || date < addDays_(today, -14)) return { ok: false, reason: "date" };
  var marks = d.marks || {}, ids = Object.keys(marks);
  if (!ids.length) return { ok: false, reason: "empty" };
  var sh = book_().getSheetByName(STUDENTS_SHEET), names = {};
  (sh ? sh.getDataRange().getValues().slice(1) : []).forEach(function (r) { if (String(r[3]).trim().toLowerCase() == t.name.toLowerCase()) names[String(r[9])] = String(r[0]); });
  attRows_().forEach(function (a) { if (sdate_(a[0]) == date && low_(a[2]) == low_(t.name) && names[String(a[3])] == null) names[String(a[3])] = String(a[4]); });   // был в группе в тот день, потом перевели
  ids = ids.filter(function (id) { return names[id] != null; });   // только ученики этого учителя
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var ash = attSheet_(), all = ash.getDataRange().getValues(), now = new Date();
    for (var r = all.length - 1; r >= 1; r--) if (sdate_(all[r][0]) == date && ids.indexOf(String(all[r][3])) >= 0) ash.deleteRow(r + 1);
    var rows = ids.map(function (id) { return [date, String(d.time || ""), t.name, id, names[id], marks[id] ? 1 : 0, u.id, now]; });
    if (rows.length) { var at = ash.getLastRow() + 1; ash.getRange(at, 1, rows.length, 5).setNumberFormat("@"); ash.getRange(at, 1, rows.length, 8).setValues(rows); }
  } finally { lock.releaseLock(); }
  return { ok: true, saved: ids.length };
}

/** «Закончил» или «Продолжает» (cont), undo: 1 — отменить. Только свои ученики. Ученик остаётся в базе и сохраняет доступ к боту. */
function cabFinish_(u, d, cont) {
  var t = teacherById_(u.id);
  if (!t) return { ok: false, reason: "not_teacher" };
  var id = String(d.id || ""), row = null, sh = book_().getSheetByName(STUDENTS_SHEET);
  (sh ? sh.getDataRange().getValues().slice(1) : []).forEach(function (r) {
    if (String(r[9]) == id && String(r[3]).trim().toLowerCase() == t.name.toLowerCase()) row = r;
  });
  if (!id || !row) return { ok: false, reason: "student" };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { return finishRow_(row, t.name, u, cont, Number(d.undo)); } finally { lock.releaseLock(); }
}
/** Записать «Закончил» или «Продолжает» (cont) для строки листа «Студенты»; undo — только снять отметку. Вызывать под замком. */
function finishRow_(row, tname, u, cont, undo) {
  var id = String(row[9]), fs = cont ? contSheet_() : finSheet_(), all = fs.getDataRange().getValues();
  for (var r = all.length - 1; r >= 1; r--) if (String(all[r][0]) == id && String(all[r][2]).trim().toLowerCase() == tname.toLowerCase()) fs.deleteRow(r + 1);
  if (!undo) {
    fs.getRange(fs.getLastRow() + 1, 1, 1, 7).setNumberFormat("@")
      .setValues([[id, cell_(String(row[0]), 100), tname, String(row[4] || ""), sdate_(row[8]),
        cont ? today_() : Utilities.formatDate(new Date(), "Asia/Tashkent", "yyyy-MM-dd HH:mm"), String(u.id)]]);
  }
  return { ok: true, until: cont && !undo ? addDays_(today_(), TEACHER_CONT) : "" };
}

/* ---------- Админ: регистрация номеров и доступ (только ADMIN_IDS) ---------- */
/** Весь список: учителя и ученики (имя, телефон, учитель, группа, статус, доступ). Ищет и фильтрует приложение у себя.
 *  now: 1 — учится сейчас (то же правило, что в группах учителя), chk: 1 — проверить оплату.
 *  groups: { "учитель|время": { type, range } } — тип и часы групп, где сейчас есть ученики. */
function admList_() {
  var out = [], c = admCtx_(), members = {}, groups = {}, low = low_;   // admCtx_, admItem_ — admin.gs
  teachersSheet_().getDataRange().getValues().slice(1).forEach(function (r) {
    if (String(r[0]).trim()) out.push({ r: "t", k: String(r[0]).trim(), n: String(r[0]).trim(), ph: String(r[1] || ""), in: r[2] ? 1 : 0, off: closed_(r[4]) ? 1 : 0 });
  });
  var sh = book_().getSheetByName(STUDENTS_SHEET);
  (sh ? sh.getDataRange().getValues().slice(1) : []).forEach(function (r) {
    if (!String(r[0]).trim() && !String(r[1]).trim()) return;
    var x = admItem_(r, c);
    if (x.now) { var gk = low(r[3]) + "|" + x.g; (members[gk] = members[gk] || []).push({ stage: String(r[2]) }); }
    out.push(x);
  });
  Object.keys(members).forEach(function (gk) {
    var time = gk.slice(gk.indexOf("|") + 1), type = lessonType_(time, members[gk]);
    groups[gk] = { type: type, range: type == "indiv" ? "" : lessonRange_(time, LESSON_HOURS[type]) };   // индив бывает 1 или 2 часа: конец не пишем
  });
  return { ok: true, list: out, groups: groups, teachers: teacherNames_() };
}

/** Ключ ученика: id контакта amoCRM или «m-…», а без них — первый номер. */
function studKey_(r) { return String(r[9]).trim() || "ph:" + String(r[1]).split(/,\s*/)[0]; }

/** Админ смотрит «Мои занятия» любого ученика. Только чтение. */
function admStud_(d) {
  var key = String(d.key || ""), sh = book_().getSheetByName(STUDENTS_SHEET);
  var row = key && sh ? sh.getDataRange().getValues().slice(1).filter(function (r) { return studKey_(r) == key; })[0] : null;
  return row ? { ok: true, student: studentView_(row) } : { ok: false, reason: "not_found" };
}

/** Кто уже есть с этим номером: { who, key, role } или null. */
function admFindPhone_(phone) {
  var hit = null;
  teachersSheet_().getDataRange().getValues().slice(1).forEach(function (r) {
    if (!hit && String(r[1]).split(/[,;\/]/).map(normPhone_).indexOf(phone) >= 0) hit = { who: "учитель " + String(r[0]).trim(), key: String(r[0]).trim(), role: "t" };
  });
  var sh = book_().getSheetByName(STUDENTS_SHEET);
  (sh ? sh.getDataRange().getValues().slice(1) : []).forEach(function (r) {
    if (!hit && String(r[1]).split(/[,;\/]/).map(normPhone_).indexOf(phone) >= 0) hit = { who: "ученик " + String(r[0]).trim(), key: studKey_(r), role: "s" };
  });
  return hit;
}

/** Новый ученик (имя, телефон, учитель, группа, оплачено до), сразу список учеников (list: [{name, phone}]) или учитель (имя, телефон). */
function admAdd_(u, d) {
  var clean = function (v) { return String(v || "").replace(/\s+/g, " ").trim().slice(0, 80); }, okPhone = function (p) { return /^998\d{9}$/.test(p); };
  if (d.role == "t") {
    var name = clean(d.name), phone = normPhone_(d.phone);
    if (name.length < 2) return { ok: false, reason: "name" };
    if (!okPhone(phone)) return { ok: false, reason: "phone" };
    var lt = LockService.getScriptLock(); lt.waitLock(30000);
    try {
      var dup = admFindPhone_(phone);
      if (dup) return { ok: false, reason: "exists", who: dup.who, key: dup.key, role: dup.role };
      if (teacherExact_(name)) return { ok: false, reason: "exists", who: "учитель " + name, key: name, role: "t" };
      var ts = teachersSheet_();
      if (ts.getRange(1, 5).getValue() != "Доступ") ts.getRange(1, 5).setValue("Доступ").setFontWeight("bold");
      ts.getRange(ts.getLastRow() + 1, 1, 1, 5).setNumberFormat("@").setValues([[cell_(name), phone, "", "", ""]]);
      return { ok: true, key: name };
    } finally { lt.releaseLock(); }
  }
  var many = Array.isArray(d.list), list = (many ? d.list : [d]).slice(0, ADMIN_MANY), tn = teacherExact_(d.teacher), group = groupName_(d.group), to = String(d.to || "").trim();
  if (!tn) return { ok: false, reason: "teacher" };
  if (!group) return { ok: false, reason: "group" };
  if (to && !/^20\d\d-\d\d-\d\d$/.test(to)) return { ok: false, reason: "date" };
  var res = [], added = [], items = [], lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var sh = studentsSheetForSync_(), W = STUDENTS_HEAD.length;
    if (sh.getRange(1, W).getValue() != STUDENTS_HEAD[W - 1]) sh.getRange(1, 1, 1, W).setValues([STUDENTS_HEAD]).setFontWeight("bold");
    list.forEach(function (x, i) {
      var n = clean(x.name), ph = normPhone_(x.phone), dup;
      if (n.length < 2) { res.push({ i: i, reason: "name" }); return; }
      if (!okPhone(ph)) { res.push({ i: i, reason: "phone" }); return; }
      if ((dup = admFindPhone_(ph))) { res.push({ i: i, reason: "exists", who: dup.who, key: dup.key, role: dup.role }); return; }
      var row = [cell_(n), ph, "Добавлен вручную", tn, cell_(group), "", "", to ? monthBefore_(to) : "", to, "m-" + (Date.now() + i) + "-" + Math.random().toString(36).slice(2, 6), "", "", "", ST_MANUAL, "", "", "да"], at = sh.getLastRow() + 1;
      sh.getRange(at, 1, 1, W).setNumberFormat("@").setValues([row]);
      row[0] = n; row[4] = group; added.push({ n: at, r: row }); res.push({ i: i, ok: 1, key: row[9] });
    });
    if (added.length) items = admFresh_(sh, added);
  } finally { lock.releaseLock(); }
  console.log("Админ " + u.id + " добавил учеников: " + added.length + " → " + tn + ", " + group);
  if (!many && !added.length) return Object.assign({ ok: false }, res[0]);
  return { ok: true, key: added.length ? added[0].r[9] : "", items: items, res: res, teacher: tn, group: group, told: Number(d.tell) && added.length ? tellMove_(added, tn, group, false, u) : null };
}

/** Открыть / закрыть доступ. Строка остаётся в базе, меняется только колонка «Доступ». */
function admAccess_(u, d) {
  var off = Number(d.off) ? 1 : 0, key = String(d.key || ""), lock = LockService.getScriptLock(), tg = "";
  lock.waitLock(30000);
  try {
    if (d.role == "t") {
      var ts = teachersSheet_(), td = ts.getDataRange().getValues(), tr = -1;
      for (var i = 1; i < td.length; i++) if (String(td[i][0]).trim() == key) { tr = i; break; }
      if (tr < 0) return { ok: false, reason: "not_found" };
      if (off && String(td[tr][2]) == String(u.id)) return { ok: false, reason: "self" };   // себе админ доступ не закрывает
      if (ts.getRange(1, 5).getValue() != "Доступ") ts.getRange(1, 5).setValue("Доступ").setFontWeight("bold");
      ts.getRange(tr + 1, 5).setValue(off ? ACCESS_CLOSED : "");
      tg = String(td[tr][2] || "");
    } else {
      var sh = book_().getSheetByName(STUDENTS_SHEET), data = sh ? sh.getDataRange().getValues() : [], row = -1, W = STUDENTS_HEAD.length;
      for (var r = 1; r < data.length; r++) {
        if (studKey_(data[r]) == key) { row = r; break; }
      }
      if (row < 0) return { ok: false, reason: "not_found" };
      var AC = 16;   // колонка «Доступ» (P); после неё — «Сейчас учится»
      if (sh.getRange(1, AC).getValue() != STUDENTS_HEAD[AC - 1]) sh.getRange(1, AC).setValue(STUDENTS_HEAD[AC - 1]).setFontWeight("bold");
      sh.getRange(row + 1, AC).setValue(off ? ACCESS_CLOSED : "");
      tg = String(data[row][10] || "");
    }
  } finally { lock.releaseLock(); }
  if (tg) CacheService.getScriptCache().remove("mb_" + tg);   // бот и приложение узнают сразу, а не через 10 минут
  console.log("Админ " + u.id + (off ? " закрыл" : " открыл") + " доступ: " + key);
  return { ok: true, off: off };
}

/** Проверка на настоящей таблице: запустить в редакторе. Записывает урок вымышленного преподавателя, читает и удаляет. */
function testLessons() {
  var out = [], tn = "ТЕСТ-" + Date.now(), today = today_(), sh = lessonsSheet_(), ok = function (n, v) { out.push((v ? "✓ " : "✗ ") + n); };
  var mine = function () { return lessonRows_().filter(function (r) { return r[1] == tn; }); };
  var fmt = function (s, c) { return s.getDataRange().getValues().slice(1).filter(function (r) { return r[c] instanceof Date; }).length; };
  out.push("время в формате времени: уроков " + fmt(sh, 2) + ", отметок " + fmt(attSheet_(), 1));
  ok("все строки читаются текстом", lessonRows_().concat(attRows_()).every(function (r) { return !(r[1] instanceof Date) && !(r[2] instanceof Date); }));
  try {
    saveLesson_(tn, today, "19:00", "group", 2, "Проверка 1", "0");
    ok("тема читается обратно", mine().length == 1 && mine()[0][2] == "19:00" && mine()[0][5] == "Проверка 1");
    saveLesson_(tn, today, "19:00", "group", 2, "10:00", "0");
    ok("вторая запись не создаёт повтор", mine().length == 1 && mine()[0][5] == "10:00");
    ok("тему не теряем при смене длительности", saveLesson_(tn, today, "19:00", "indiv", 1, null, "0") == "10:00");
    var g = dayGroups_({ name: tn }, { "19:00": [{ id: "x", n: "ТЕСТ", to: "", chk: 0, stage: "", ph: "", tg: "" }] }, today, attRows_(), lessonRows_());
    ok("группа показывает тему", g.length == 1 && g[0].topic == "10:00");
  } catch (e) { out.push("✗ " + e); }
  var v = sh.getDataRange().getValues(); for (var i = v.length - 1; i >= 1; i--) if (v[i][1] == tn) sh.deleteRow(i + 1);
  ok("после проверки чисто", !mine().length);
  console.log(out.join("\n"));
  return out;
}
