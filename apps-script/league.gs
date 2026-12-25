/* ===== Лига, награды за XP, Speaking club, опрос и «Приведи друга» (файл league.gs) =====
 *
 * Что делает:
 *  • Лига недели — общий рейтинг всех учеников по XP, набранным с понедельника (по Ташкенту).
 *    Топ-3 получают значок в приложении. Имена показываются как «Имя Ф.».
 *  • Награда — бесплатный Speaking club за 500 XP (сейчас выключена, см. REWARD_ON). Заявка пишется на лист «Награды»
 *    и приходит в тот же Telegram-чат, что и заявки (LEADS_CHAT_ID).
 *  • Speaking club — расписание берётся с листа «Speaking club» (его заполняет менеджер),
 *    записи пишутся на лист «Speaking club — записи».
 *  • Опрос (0–10) — ответы на листе «Опрос». Оценка 6 и ниже сразу приходит в чат заявок.
 *  • Приведи друга — ссылка t.me/orientenglish_bot?start=ref_<ID>. Сколько друзей пришло,
 *    считается по листу «Подписчики» (колонка «Источник»). В заявке друга менеджер видит, кто его пригласил.
 *
 * Установка: 1) добавить этот файл; 2) в «Код» в doPost уже есть строка с LEAGUE_ACTIONS;
 * 3) один раз запустить setupLeague (создаст листы); 4) новая версия развертывания.
 * Ключи берутся из «Свойств скрипта»: BOT_TOKEN, LEADS_CHAT_ID (новых ключей не нужно).
 */

var LEAGUE_ACTIONS = ["xp", "league", "redeem", "nps", "sc", "scbook"];
var REWARD_ON = false;          // награда за XP временно выключена. Вернуть: true здесь и SHOW_REWARD=true в index.html
var REWARD_XP = 500;            // сколько стоит бесплатный Speaking club
var XP_FIRST_MAX = 5000;        // сколько XP принимаем при первой синхронизации (то, что набрано до лиги)
var XP_HOUR_MAX = 1500;         // больше этого за час не засчитываем (защита от накрутки)
var LEAGUE_SHEET = "Лига", REWARDS_SHEET = "Награды", NPS_SHEET = "Опрос";
var WEEK_SHEET = "Неделя";      // сколько каждый занимался на этой неделе: из этого вечером в воскресенье собирается итог (daily.gs)
var SC_SHEET = "Speaking club", SC_BOOK_SHEET = "Speaking club — записи";

/** Запустить один раз: создаёт листы с заголовками и пример расписания (помечен как ДЕМО). */
function setupLeague() {
  leagueSheet_(); rewardsSheet_(); npsSheet_(); scBookSheet_();
  var sh = scSheet_();
  if (sh.getLastRow() < 2) {
    var d = new Date(Date.now() + 3 * 864e5);
    sh.appendRow([Utilities.formatDate(d, "Asia/Tashkent", "yyyy-MM-dd"), "19:00", "ДЕМО: Travel stories", 6, "Teacher", "ДЕМО — удалите эту строку и впишите настоящее расписание"]);
  }
  console.log("Готово: листы «Лига», «Награды», «Опрос», «Speaking club», «Speaking club — записи»");
}

function handleLeague(d) {
  var out;
  try {
    var u = leagueUser_(d.init);
    if (!u) out = { ok: false, reason: "no_telegram" };
    else if (typeof isMember_ == "function" && !isMember_(u.id)) out = { ok: false, reason: "not_student" };   // только свои (students.gs)
    else if (d.action == "xp") out = leagueXp_(u, Number(d.xp) || 0, d.wk);
    else if (d.action == "league") out = leagueTop_(u);
    else if (d.action == "redeem") out = leagueRedeem_(u, d);
    else if (d.action == "nps") out = leagueNps_(u, d);
    else if (d.action == "sc") out = { ok: true, list: scList_(u.id) };
    else if (d.action == "scbook") out = scBook_(u, d);
    else out = { ok: false, reason: "action" };
  } catch (err) {
    console.error("league: " + err); if (typeof noteError_ == "function") noteError_("лига", err);
    out = { ok: false, reason: "error" };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- Кто пишет: проверяем подпись Telegram ---------- */
function leagueUser_(raw) {
  var token = PropertiesService.getScriptProperties().getProperty("BOT_TOKEN");
  var f = token ? checkTelegramSignature_(String(raw || ""), token) : null;   // функция из students.gs
  if (!f || !f.user) return null;
  var t = JSON.parse(f.user), ln = String(t.last_name || "").trim();
  return {
    id: String(t.id),
    short: (String(t.first_name || "").trim() + (ln ? " " + ln.charAt(0).toUpperCase() + "." : "")).slice(0, 40) || "—",
    full: ((t.first_name || "") + " " + (t.last_name || "")).trim().slice(0, 80),
    username: String(t.username || "").slice(0, 60)
  };
}

/* ---------- Листы ---------- */
function mkSheet_(name, head) {
  var ss = book_(), sh = ss.getSheetByName(name);   // book_() — из leads.gs
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(head); sh.setFrozenRows(1); sh.getRange(1, 1, 1, head.length).setFontWeight("bold"); }
  return sh;
}
function leagueSheet_() { return mkSheet_(LEAGUE_SHEET, ["Telegram ID", "Имя", "XP всего", "Неделя", "XP на начало недели", "Потрачено XP", "Обновлено"]); }
function rewardsSheet_() { return mkSheet_(REWARDS_SHEET, ["Дата", "Telegram ID", "Имя", "Username", "Награда", "XP", "Занятие", "Статус"]); }
function npsSheet_() { return mkSheet_(NPS_SHEET, ["Дата", "Telegram ID", "Имя", "Username", "Оценка 0–10", "Комментарий"]); }
function scSheet_() { return mkSheet_(SC_SHEET, ["Дата (ГГГГ-ММ-ДД)", "Время", "Тема", "Мест", "Ведущий", "Комментарий"]); }
function scBookSheet_() { return mkSheet_(SC_BOOK_SHEET, ["Дата записи", "Занятие", "Тема", "Telegram ID", "Имя", "Username", "Оплата"]); }

/** Понедельник текущей недели по Ташкенту, например "2026-12-14". */
function weekKey_() {
  var t = new Date(Date.now() + 5 * 3600000), wd = (t.getUTCDay() + 6) % 7;
  var m = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() - wd));
  return Utilities.formatDate(m, "UTC", "yyyy-MM-dd");
}
function sheetDate_(v) { return v instanceof Date ? Utilities.formatDate(v, "Asia/Tashkent", "yyyy-MM-dd") : String(v || "").trim(); }
function sheetTime_(v) { return v instanceof Date ? Utilities.formatDate(v, "Asia/Tashkent", "HH:mm") : String(v || "").trim(); }

/** Находит или создаёт строку ученика. Возвращает {row, v:[...7]} и переводит неделю, если началась новая. */
function leagueRow_(sh, u) {
  var n = sh.getLastRow() - 1, data = n > 0 ? sh.getRange(2, 1, n, 7).getValues() : [], wk = weekKey_();
  for (var i = 0; i < data.length; i++) if (String(data[i][0]) == u.id) {
    var v = data[i];
    if (sheetDate_(v[3]) != wk) { v[3] = wk; v[4] = Number(v[2]) || 0; }
    v[1] = cell_(u.short);
    return { row: i + 2, v: v, isNew: false };
  }
  return { row: sh.getLastRow() + 1, v: [u.id, cell_(u.short), 0, wk, 0, 0, new Date()], isNew: true };
}

/** Своя очередь для листов лиги. Общую (getScriptLock) держат обновление из amoCRM, слова, напоминания и админ:
 *  из-за них сохранение очков не дожидалось и падало с «Тайм-аут блокировки». Веб-приложение и запуски работают
 *  от имени владельца, поэтому getUserLock здесь — вторая очередь, одна на всех. Брать её только в этом файле. */
function leagueLock_() { var lock = LockService.getUserLock(); lock.waitLock(20000); return lock; }
/** Освобождаем очередь только после того, как изменения действительно попали в таблицу. */
function leagueUnlock_(lock) { try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); } }

/* ---------- XP ---------- */
/** Очки и итог недели (wk, необязательно) сохраняются за один заход в очередь. */
function leagueXp_(u, xp, wk) {
  var lock = leagueLock_();
  try {
    var sh = leagueSheet_(), r = leagueRow_(sh, u), old = Number(r.v[2]) || 0;
    if (xp > old) {
      var add = xp - old;
      if (r.isNew) { add = Math.min(add, XP_FIRST_MAX); r.v[4] = add; }   // старые XP не идут в недельную лигу
      else {
        var cache = CacheService.getScriptCache(), ck = "xph_" + u.id, used = Number(cache.get(ck) || 0);
        add = Math.max(0, Math.min(add, XP_HOUR_MAX - used));
        cache.put(ck, String(used + add), 3600);
      }
      r.v[2] = old + add;
    }
    r.v[6] = new Date();
    if (r.isNew) sh.appendRow(r.v); else sh.getRange(r.row, 1, 1, 7).setValues([r.v]);
    if (wk) weekSave_(u, wk);
    return { ok: true, total: Number(r.v[2]) };
  } finally { leagueUnlock_(lock); }
}

/** Итог недели ученика: дни, слова, главы, предложения. Одна строка на человека. Вызывать внутри очереди лиги (leagueXp_). */
function weekSheet_() { return mkSheet_(WEEK_SHEET, ["Telegram ID", "Имя", "Неделя с", "Дней", "Слов", "Глав", "Предложений", "Дней на прошлой неделе", "Обновлено"]); }
function weekSave_(u, w) {
  var wk = weekKey_(), num = function (x, max) { return Math.max(0, Math.min(max, Math.floor(Number(x) || 0))); };
  if (!w || String(w.k) != wk) return;
  var v = [num(w.d, 7), num(w.w, 500), num(w.c, 200), num(w.s, 2000)];
  var sh = weekSheet_(), n = sh.getLastRow() - 1, data = n > 0 ? sh.getRange(2, 1, n, 9).getValues() : [], row = 0, prev = 0;
  for (var i = 0; i < data.length; i++) if (String(data[i][0]) == u.id) {
    var was = sheetDate_(data[i][2]); row = i + 2;
    if (was == wk) { v = v.map(function (x, k) { return Math.max(x, Number(data[i][3 + k]) || 0); }); prev = Number(data[i][7]) || 0; }   // занимался с двух телефонов: берём больше
    else if (was == addDays_(wk, -7)) prev = Number(data[i][3]) || 0;
    break;
  }
  var line = [u.id, cell_(u.short), wk].concat(v, [prev, new Date()]);
  if (row) sh.getRange(row, 1, 1, 9).setValues([line]); else sh.appendRow(line);
}

function leagueTop_(u) {
  var sh = leagueSheet_(), n = sh.getLastRow() - 1, wk = weekKey_();
  var data = n > 0 ? sh.getRange(2, 1, n, 7).getValues() : [];
  var rows = data.map(function (v) {
    var w = sheetDate_(v[3]) == wk ? (Number(v[2]) || 0) - (Number(v[4]) || 0) : 0;
    return { id: String(v[0]), n: String(v[1]), w: w, total: Number(v[2]) || 0, spent: Number(v[5]) || 0 };
  }).filter(function (x) { return x.w > 0 || x.id == u.id; });
  rows.sort(function (a, b) { return b.w - a.w; });
  var me = null, rank = 0;
  for (var i = 0; i < rows.length; i++) if (rows[i].id == u.id) { me = rows[i]; rank = me.w > 0 ? i + 1 : 0; }
  return {
    ok: true, week: wk,
    top: rows.filter(function (x) { return x.w > 0; }).slice(0, 10).map(function (x) { return { n: x.n, w: x.w, me: x.id == u.id }; }),
    me: { rank: rank, w: me ? me.w : 0, total: me ? me.total : 0, balance: me ? me.total - me.spent : 0, invited: invitedCount_(u.id) },
    price: REWARD_XP, sc: scList_(u.id).length,   // sc — сколько занятий Speaking club в расписании: если 0, приложение прячет раздел
    players: rows.filter(function (x) { return x.w > 0; }).length
  };
}

/* ---------- Награда: бесплатный Speaking club за 500 XP ---------- */
function leagueRedeem_(u, d) {
  if (!REWARD_ON) return { ok: false, reason: "off" };   // XP не списываются
  var lock = leagueLock_();
  var slotTxt = "";
  try {
    // Награды — только студентам и преподавателям (кто вошёл по номеру телефона). XP считает само приложение,
    // поэтому посторонний мог бы накрутить их и получить бесплатное занятие.
    if (!isStudentOrTeacher_(u.id)) return { ok: false, reason: "not_student" };
    var sh = leagueSheet_(), r = leagueRow_(sh, u), bal = (Number(r.v[2]) || 0) - (Number(r.v[5]) || 0);
    if (r.isNew || bal < REWARD_XP) return { ok: false, reason: "balance", balance: Math.max(0, bal) };
    var s = d.slot ? scFind_(String(d.slot), u.id) : null;
    if (d.slot && !s) return { ok: false, reason: "slot" };
    if (s && s.left <= 0) return { ok: false, reason: "full" };
    if (s && s.mine) return { ok: false, reason: "already" };
    r.v[5] = (Number(r.v[5]) || 0) + REWARD_XP; r.v[6] = new Date();
    sh.getRange(r.row, 1, 1, 7).setValues([r.v]);
    if (s) { slotTxt = s.date + " " + s.time + " · " + s.topic; scBookSheet_().appendRow([new Date(), s.date + " " + s.time, s.topic, u.id, cell_(u.full), u.username ? cell_("@" + u.username) : "", "500 XP"]); }
    rewardsSheet_().appendRow([new Date(), u.id, cell_(u.full), u.username ? cell_("@" + u.username) : "", "Бесплатный Speaking club", REWARD_XP, slotTxt || "выберет с менеджером", "Новая"]);
  } finally { leagueUnlock_(lock); }
  leagueNotify_("🎁 Награда за XP: бесплатный Speaking club\n\n👤 " + u.full + (u.username ? " (@" + u.username + ")" : "") + "\n🆔 " + u.id +
    "\n🗓 " + (slotTxt || "занятие не выбрано — свяжитесь с учеником") + "\n💎 Списано " + REWARD_XP + " XP");
  return { ok: true, slot: slotTxt };
}

/** Студент (Telegram ID есть на листе «Студенты» — появляется после входа по номеру) или преподаватель. */
function isStudentOrTeacher_(uid) {
  uid = String(uid);
  if (typeof teacherById_ == "function" && teacherById_(uid)) return true;
  var sh = book_().getSheetByName(STUDENTS_SHEET);   // STUDENTS_SHEET — из students.gs
  if (!sh || sh.getLastRow() < 2) return false;
  var data = sh.getDataRange().getValues(), col = data[0].map(String).indexOf("Telegram ID");
  if (col < 0) return false;
  for (var r = 1; r < data.length; r++) if (String(data[r][col]) == uid && !accessClosed_(data[0], data[r])) return true;   // accessClosed_ — в students.gs
  return false;
}

/* ---------- Speaking club: расписание и запись ---------- */
function scList_(uid) {
  var sh = scSheet_(), n = sh.getLastRow() - 1;
  if (n < 1) return [];
  var bsh = scBookSheet_(), bn = bsh.getLastRow() - 1, books = bn > 0 ? bsh.getRange(2, 2, bn, 3).getValues() : [];
  var today = Utilities.formatDate(new Date(), "Asia/Tashkent", "yyyy-MM-dd");
  return sh.getRange(2, 1, n, 5).getValues().map(function (v) {
    var date = sheetDate_(v[0]), time = sheetTime_(v[1]), key = date + " " + time;
    var taken = books.filter(function (b) { return String(b[0]) == key; });
    return { key: key, date: date, time: time, topic: String(v[2] || ""), lead: String(v[4] || ""),
             left: Math.max(0, (Number(v[3]) || 6) - taken.length), mine: taken.some(function (b) { return String(b[2]) == String(uid); }) };
  }).filter(function (x) { return /^\d{4}-\d\d-\d\d$/.test(x.date) && x.date >= today && !/^ДЕМО/i.test(x.topic); })
    .sort(function (a, b) { return a.key < b.key ? -1 : 1; }).slice(0, 12);
}
function scFind_(key, uid) { return scList_(uid || "").filter(function (x) { return x.key == key; })[0] || null; }

function scBook_(u, d) {
  var lock = leagueLock_();
  var s;
  try {
    s = scList_(u.id).filter(function (x) { return x.key == String(d.slot || ""); })[0];
    if (!s) return { ok: false, reason: "slot" };
    if (s.mine) return { ok: false, reason: "already" };
    if (s.left <= 0) return { ok: false, reason: "full" };
    scBookSheet_().appendRow([new Date(), s.key, s.topic, u.id, cell_(u.full), u.username ? cell_("@" + u.username) : "", "обычная запись"]);
  } finally { leagueUnlock_(lock); }
  leagueNotify_("🗣 Запись на Speaking club\n\n👤 " + u.full + (u.username ? " (@" + u.username + ")" : "") + "\n🗓 " + s.key + " · " + s.topic);
  return { ok: true };
}

/* ---------- Опрос удовлетворённости ---------- */
function leagueNps_(u, d) {
  var score = Math.max(0, Math.min(10, Math.round(Number(d.score))));
  if (isNaN(score)) return { ok: false, reason: "score" };
  var c = CacheService.getScriptCache();
  if (c.get("nps_" + u.id)) return { ok: true };    // не чаще раза в сутки
  c.put("nps_" + u.id, "1", 86400);
  var note = String(d.comment || "").slice(0, 500);
  npsSheet_().appendRow([new Date(), u.id, cell_(u.full), u.username ? cell_("@" + u.username) : "", score, cell_(note, 500)]);
  if (score <= 6) leagueNotify_("⚠️ Низкая оценка в опросе: " + score + "/10\n\n👤 " + u.full + (u.username ? " (@" + u.username + ")" : "") + (note ? "\n💬 " + note : "") + "\nСвяжитесь с учеником.");
  return { ok: true };
}

/* ---------- Приведи друга ---------- */
function invitedCount_(uid) {
  var sh = book_().getSheetByName(SUBS_SHEET);   // SUBS_SHEET — из bot.gs («Подписчики»)
  if (!sh || sh.getLastRow() < 2) return 0;
  var key = "ref_" + uid;
  return sh.getRange(2, 5, sh.getLastRow() - 1, 1).getValues().filter(function (r) { return String(r[0]) == key; }).length;
}
/** Строка для заявки: кто пригласил этого человека (используется в leads.gs). */
function refLine_(uid) {
  try {
    var sh = book_().getSheetByName(SUBS_SHEET);
    if (!sh) return "";
    var r = subsRow_(sh, uid); if (r < 0) return "";
    var src = String(sh.getRange(r, 5).getValue()), m = src.match(/^ref_(\d+)$/);
    if (!m) return "";
    var ir = subsRow_(sh, m[1]), who = ir > 0 ? sh.getRange(ir, 2, 1, 2).getValues()[0] : ["", ""];
    return "🤝 Пригласил друг: " + (who[0] || "ID " + m[1]) + (who[1] ? " " + who[1] : "") + "\n";
  } catch (e) { return ""; }
}

function leagueNotify_(text) {
  var p = PropertiesService.getScriptProperties(), token = p.getProperty("BOT_TOKEN"), chat = p.getProperty("LEADS_CHAT_ID");
  if (!token || !chat) return;
  UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
    method: "post", contentType: "application/json", payload: JSON.stringify({ chat_id: chat, text: text }), muteHttpExceptions: true
  });
}
