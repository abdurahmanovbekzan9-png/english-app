/* ===== Активность: кто вошёл и кто занимается (файл activity.gs) =====
 *
 * Админам (ADMIN_IDS) в бот сразу приходит сообщение, когда:
 *  • ученик или преподаватель вошёл в бот или приложение первый раз;
 *  • тот же человек вошёл с другого Telegram;
 *  • кто-то отправил свой номер, а его нет в базе (не чаще раза в 6 часов с одного номера).
 * Повторный вход с того же Telegram не считается. Ночью (23:00–07:00) сообщения приходят без звука.
 * Все события остаются на листе «Входы» (создастся сам).
 *
 * В приложении: «Ученики и группы» → «Активность» (действие aact, только для админов).
 * Выключить сообщения: JOIN_NOTIFY = false.
 */

var JOIN_NOTIFY = true;
var JOIN_SHEET = "Входы";
var JOIN_HEAD = ["Когда", "Событие", "Имя", "Телефон", "Преподаватель", "Время", "Telegram ID", "Telegram"];
var EV_STUDENT = "вошёл ученик", EV_TEACHER = "вошёл преподаватель", EV_OTHER = "вошёл с другого Telegram", EV_NONE = "номера нет в базе";

function joinSheet_() { return mkSheet_(JOIN_SHEET, JOIN_HEAD); }
function phoneText_(p) { var d = normPhone_(String(p || "").split(/[,;\/]/)[0]); return d.length == 12 ? "+" + d.slice(0, 3) + " " + d.slice(3, 5) + " " + d.slice(5, 8) + " " + d.slice(8, 10) + " " + d.slice(10) : d ? "+" + d : ""; }

/**
 * Человек отправил свой номер. o: { role: "s" | "t" | "", was: прежний Telegram ID, tg: Telegram ID, from: { first_name, last_name, username },
 *   name, phone, teacher, time, key: ключ ученика, now: учится ли сейчас }. role пустая — номера нет в базе.
 * Ошибка здесь никогда не мешает самому входу.
 */
function joinNote_(o) {
  try {
    var tg = String(o.tg || "");
    if (!tg || o.role && String(o.was || "") == tg || isAdmin_(tg)) return false;
    var c = CacheService.getScriptCache(), key = "jn_" + (o.role ? tg + o.role : "x" + o.phone);
    if (c.get(key)) return false;                    // приложение и бот получают номер почти одновременно
    c.put(key, "1", 21600);
    var ev = !o.role ? EV_NONE : o.was ? EV_OTHER : o.role == "t" ? EV_TEACHER : EV_STUDENT, f = o.from || {};
    var nick = f.username ? "@" + String(f.username).replace(/^@/, "") : "", full = ((f.first_name || "") + " " + (f.last_name || "")).trim(), name = o.name || full;
    var sh = joinSheet_();
    sh.getRange(sh.getLastRow() + 1, 1, 1, 8).setNumberFormat("@").setValues([[Utilities.formatDate(new Date(), "Asia/Tashkent", "yyyy-MM-dd HH:mm"), ev,
      cell_(name, 100), String(o.phone || ""), cell_(o.teacher || "", 80), cell_(o.time || "", 40), tg, cell_(nick, 60)]]);
    if (!JOIN_NOTIFY) return true;
    var l = [{ "вошёл ученик": "🎓 Новый ученик вошёл", "вошёл преподаватель": "👩‍🏫 Преподаватель вошёл", "вошёл с другого Telegram": "🔁 Вход с другого Telegram", "номера нет в базе": "❓ Не смог войти: номера нет в базе" }[ev], "", name || "Без имени"];
    if (o.role == "s") l.push([o.teacher, o.time].filter(String).join(", ") || "Преподаватель не указан");
    if (o.role == "s" && !o.now) l.push("Сейчас не учится");
    if (ev == EV_OTHER) l.push(o.role == "t" ? "Преподаватель" : "Ученик");
    l.push(phoneText_(o.phone));
    if (nick || o.role && full && full != name) l.push("Telegram: " + [full != name ? full : "", nick].filter(String).join(", "));
    if (!o.role) l.push("", "Если это ваш ученик, добавьте его.");
    else { var n = joinCount_(); l.push("", "Уже вошли: учеников " + n.si + " из " + n.sa + ", преподавателей " + n.ti + " из " + n.ta); }
    var u = appUrl_(""), go = o.role == "s" && o.key ? "go=adm&k=" + encodeURIComponent(o.key) : "go=act";
    adminSay_(l.join("\n"), { reply_markup: { inline_keyboard: [[{ text: o.role == "s" ? "Открыть карточку" : o.role ? "Активность" : "Добавить ученика", web_app: { url: u + (u.indexOf("?") < 0 ? "?" : "&") + go } }]] }, disable_notification: nightNow_() });
    return true;
  } catch (e) { console.error("joinNote: " + e); if (typeof noteError_ == "function") noteError_("сообщение о входе", e); return false; }
}
function nightNow_() { var h = tashParts_(new Date()).hh; return h >= 23 || h < 7; }

/** Сколько вошло: ученики, которые учатся сейчас, и преподаватели. */
function joinCount_() {
  var r = { si: 0, sa: 0, ti: 0, ta: 0 }, sh = book_().getSheetByName(STUDENTS_SHEET);
  (sh ? sh.getDataRange().getValues().slice(1) : []).forEach(function (x) { if (String(x[16] || "")) { r.sa++; if (x[10]) r.si++; } });
  teachersSheet_().getDataRange().getValues().slice(1).forEach(function (x) { if (String(x[0]).trim()) { r.ta++; if (x[2]) r.ti++; } });
  return r;
}

/* ---------- Экран «Активность» ---------- */
function admActivity_() {
  var today = today_(), su = function (d) { return new Date(d + "T00:00:00Z").getUTCDay() == 0; }, prev = addDays_(today, -1);
  if (su(prev)) prev = addDays_(prev, -1);           // в воскресенье уроков нет
  var c = admCtx_(), act = lastActive_(), when = function (v) { return v instanceof Date ? Utilities.formatDate(v, "Asia/Tashkent", "yyyy-MM-dd HH:mm") : String(v || ""); };
  var sh = book_().getSheetByName(STUDENTS_SHEET), groups = {}, inn = {}, all = {}, st = [], log = [], seen = {};

  // Последние события с листа «Входы»
  joinSheet_().getDataRange().getValues().slice(1).slice(-60).forEach(function (r) {
    log.push({ d: when(r[0]), ev: r[1] == EV_NONE ? "no" : r[1] == EV_TEACHER ? "t" : r[1] == EV_OTHER ? "o" : "s", n: String(r[2]), ph: String(r[3]), t: String(r[4]), g: String(r[5]), un: String(r[7] || "").replace(/^'?@?/, "") });
    seen[String(r[6])] = 1;
  });
  (sh ? sh.getDataRange().getValues().slice(1) : []).forEach(function (r) {
    var now = admChk_(r, c) !== null, id = String(r[10] || "").trim(), tk = low_(r[3]), g = String(r[4]).trim();
    if (now && tk) { (groups[tk] = groups[tk] || {})[g] = 1; all[tk] = (all[tk] || 0) + 1; if (id) inn[tk] = (inn[tk] || 0) + 1; }
    if (!id) return;
    st.push({ k: studKey_(r), n: String(r[0]), t: String(r[3]).trim(), g: g, now: now ? 1 : 0, last: act[id] || "", at: when(r[11]) });
    if (!seen[id] && r[11]) log.push({ d: when(r[11]), ev: "s", n: String(r[0]), ph: "", t: String(r[3]).trim(), g: g, un: "" });   // вошли до того, как появился лист «Входы»
  });

  // Преподаватели: в скольких группах отметили урок сегодня и в прошлый учебный день, когда последний раз что-то отмечали
  var done = {}, touch = {}, upd = function (n, v) { var k = low_(n), d = when(v); if (d && (!touch[k] || d > touch[k])) touch[k] = d; };
  attRows_().forEach(function (a) { var d = sdate_(a[0]); if (d == today || d == prev) done[d + "|" + low_(a[2]) + "|" + String(a[1]).trim()] = 1; upd(a[2], a[7]); });
  lessonRows_().forEach(function (r) { upd(r[1], r[7]); });
  var cnt = function (tk, d) { return Object.keys(groups[tk] || {}).filter(function (g) { return done[d + "|" + tk + "|" + g]; }).length; };
  var ts = teachersSheet_().getDataRange().getValues().slice(1).filter(function (r) { return String(r[0]).trim(); }).map(function (r) {
    var tk = low_(r[0]), id = String(r[2] || "").trim();
    if (id && !seen[id] && r[3]) log.push({ d: when(r[3]), ev: "t", n: String(r[0]).trim(), ph: "", t: "", g: "", un: "" });
    return { n: String(r[0]).trim(), ph: r[1] ? 1 : 0, in: id ? 1 : 0, g: Object.keys(groups[tk] || {}).length, p: cnt(tk, prev), d: cnt(tk, today), last: touch[tk] || "", si: inn[tk] || 0, sa: all[tk] || 0 };
  });
  log.sort(function (a, b) { return a.d < b.d ? 1 : -1; });
  st.sort(function (a, b) { return b.now - a.now || (a.last < b.last ? 1 : a.last > b.last ? -1 : a.n.localeCompare(b.n)); });
  var wk = addDays_(today, -6), n = joinCount_();
  return { ok: true, today: today, prev: prev, off: su(today) ? 1 : 0, count: n, act: { d: st.filter(function (x) { return x.last == today; }).length, w: st.filter(function (x) { return x.last >= wk; }).length }, log: log.slice(0, 40), ts: ts, st: st.slice(0, 300) };
}

/** Пробное сообщение админам: как будет выглядеть уведомление. Запустить в редакторе. */
function testJoin() {
  var id = "test" + Date.now();
  var r = joinNote_({ role: "s", was: "", tg: id, from: { first_name: "Проверка" }, name: "ПРОВЕРКА: вымышленный ученик", phone: "998000000000", teacher: "Преподаватель", time: "18:00", key: "", now: 1 });
  var sh = joinSheet_(), v = sh.getDataRange().getValues(); for (var i = v.length - 1; i >= 1; i--) if (String(v[i][6]) == id) sh.deleteRow(i + 1);
  var a = admActivity_();
  console.log((r ? "✓ сообщение отправлено" : "✗ не отправлено") + "\n" + (a.ok ? "✓ экран «Активность»: событий " + a.log.length + ", преподавателей " + a.ts.length + ", вошли ученики " + a.count.si + " из " + a.count.sa + ", занимались сегодня " + a.act.d : "✗ экран"));
}
