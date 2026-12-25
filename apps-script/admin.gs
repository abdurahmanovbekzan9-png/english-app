/* ===== Админ: ученики и группы (файл admin.gs) =====
 *
 * Что может админ (только ADMIN_IDS) из приложения:
 *  • добавить одного ученика или сразу список в группу преподавателя;
 *  • перевести одного или нескольких учеников к другому преподавателю или на другое время;
 *  • исправить имя, телефон и дату «Оплачено до»;
 *  • отметить «Продолжает» (ещё 7 дней) или «Закончил», вернуть обратно;
 *  • закрыть и открыть вход, удалить того, кого добавил вручную по ошибке.
 *
 * ПОЧЕМУ ПРАВКИ НЕ ПРОПАДАЮТ. Лист «Студенты» каждые 3 часа переписывается из amoCRM (syncStudents).
 * Поэтому правки учеников из amoCRM хранятся на листе «Правки»: что было в amoCRM и что поставил админ.
 * При каждом обновлении:
 *  • в amoCRM всё ещё старое значение → действует правка админа;
 *  • в amoCRM поставили то же самое или что-то новое → правка больше не нужна, действует amoCRM.
 * Сама amoCRM отсюда не меняется.
 *
 * Установка: добавить файл → новая версия развёртывания. Лист «Правки» создастся сам.
 */

var EDIT_SHEET = "Правки";
var EDIT_HEAD = ["amo контакт", "Ученик", "Поле", "Было в amoCRM", "Стало", "Когда", "Изменил (Telegram ID)"];
var EDIT_COL = { "имя": 0, "телефон": 1, "учитель": 3, "время": 4, "оплачено до": 8 };   // поле → номер колонки листа «Студенты»
var ADMIN_MANY = 30;   // столько учеников можно перевести или добавить за раз

function editsSheet_() { return mkSheet_(EDIT_SHEET, EDIT_HEAD); }
function low_(v) { return String(v == null ? "" : v).trim().toLowerCase(); }
function sameVal_(a, b) { return low_(sdate_(a)) == low_(sdate_(b)); }
function isManual_(r) { return !/^\d+$/.test(String(r[9]).trim()); }   // добавлен вручную: id «m-…» или пусто
function monthBefore_(d) { var x = new Date(d + "T00:00:00Z"); x.setUTCMonth(x.getUTCMonth() - 1); return Utilities.formatDate(x, "UTC", "yyyy-MM-dd"); }

/** Время группы: «8», «8:00», «18.30» → «08:00», «18:30». Остальное оставляем как есть. */
function groupName_(v) {
  var s = String(v || "").replace(/\s+/g, " ").trim().slice(0, 40), m = s.match(/^(\d{1,2})(?:[:.\s](\d\d))?$/);
  return m && Number(m[1]) < 24 && Number(m[2] || 0) < 60 ? pad_(Number(m[1])) + ":" + (m[2] || "00") : s;
}
function teacherExact_(v) { return teacherNames_().filter(function (x) { return low_(x) == low_(v); })[0] || ""; }

/* ---------- Запросы ---------- */
function admAction_(u, d) {
  var f = { alist: function () { return admList_(); }, aadd: admAdd_, astud: function (u, d) { return admStud_(d); }, aaccess: admAccess_,
            amove: admMove_, aedit: admEdit_, afin: admFin_, acont: admFin_, adel: admDel_, aact: function () { return admActivity_(); } }[d.action];
  return f ? f(u, d) : { ok: false, reason: "action" };
}

/* ---------- Список и строка ученика для приложения ---------- */
/** Всё, что нужно, чтобы понять, учится ли человек сейчас. */
function admCtx_() {
  var fin = {}, start = {}, ed = {};
  finSheet_().getDataRange().getValues().slice(1).forEach(function (r) { var k = low_(r[2]); (fin[k] = fin[k] || {})[String(r[0])] = sdate_(r[4]); });
  editsSheet_().getDataRange().getValues().slice(1).forEach(function (r) { var k = String(r[0]); (ed[k] = ed[k] || []).push([String(r[2]), sdate_(r[3])]); });
  return { today: today_(), came: lastCame_(), fin: fin, start: start, ed: ed };
}
/** null — сейчас не учится, 0 — учится, 1 — проверить оплату, 2 — продолжает без новой оплаты. */
function admChk_(r, c) {
  var tk = low_(r[3]);
  if (!tk && !sdate_(r[8])) return null;   // без учителя и без даты оплаты: в amoCRM нет «Покупателя», это прошлые ученики
  return rowInGroup_(r, c.came, c.today, c.fin[tk] || {}, c.today);
}
function admItem_(r, c) {
  var chk = admChk_(r, c);
  return { r: "s", k: studKey_(r), n: String(r[0]), ph: String(r[1]), t: String(r[3]).trim(), g: String(r[4]).trim(), to: sdate_(r[8]),
    st: String(r[13] || ""), now: chk === null ? 0 : 1, chk: chk || 0, in: r[10] ? 1 : 0, off: closed_(r[15]) ? 1 : 0, tg: String(r[12] || ""),
    man: isManual_(r) ? 1 : 0, ed: c.ed[String(r[9]).trim()] };
}

/** Строки листа «Студенты» по ключам: [{ n: номер строки, r: значения }]. */
function admRows_(sh, keys) {
  var want = {}; keys.forEach(function (k) { want[String(k)] = 1; });
  var out = []; (sh ? sh.getDataRange().getValues() : []).forEach(function (r, i) { if (i && want[studKey_(r)]) out.push({ n: i + 1, r: r }); });
  return out;
}

/** Меняет поля в строке листа и, если ученик из amoCRM, запоминает правку. ch: { "учитель": "...", "время": "..." } */
function setFields_(sh, x, ch, uid) {
  Object.keys(ch).forEach(function (f) {
    var c = EDIT_COL[f], v = String(ch[f]);
    if (sameVal_(x.r[c], v)) return;
    if (!isManual_(x.r)) editSave_(String(x.r[9]).trim(), String(x.r[0]), f, sdate_(x.r[c]), v, uid);
    x.r[c] = v; sh.getRange(x.n, c + 1).setNumberFormat("@").setValue(cell_(v));
    if (f == "оплачено до") { x.r[7] = v ? monthBefore_(v) : ""; sh.getRange(x.n, 8).setNumberFormat("@").setValue(x.r[7]); }
  });
}
function editSave_(id, name, f, was, v, uid) {
  var sh = editsSheet_(), data = sh.getDataRange().getValues(), row = -1;
  for (var i = 1; i < data.length; i++) if (String(data[i][0]) == id && String(data[i][2]) == f) { row = i; break; }
  if (row >= 0) was = sdate_(data[row][3]);              // помним самое первое значение: то, что стоит в amoCRM
  if (row >= 0 && sameVal_(was, v)) { sh.deleteRow(row + 1); return; }   // вернули как в amoCRM: правка не нужна
  sh.getRange(row >= 0 ? row + 1 : sh.getLastRow() + 1, 1, 1, 7).setNumberFormat("@")
    .setValues([[id, cell_(name), f, cell_(was), cell_(v), Utilities.formatDate(new Date(), "Asia/Tashkent", "yyyy-MM-dd HH:mm"), String(uid)]]);
}

/** Обновить колонку «Сейчас учится» и вернуть строки для приложения. */
function admFresh_(sh, list) {
  var c = admCtx_();
  return list.map(function (x) {
    var chk = admChk_(x.r, c), v = chk === null ? "" : chk ? "проверить оплату" : "да";
    if (String(x.r[16] || "") != v) { x.r[16] = v; sh.getRange(x.n, 17).setValue(v); }
    return admItem_(x.r, c);
  });
}

/* ---------- Перевод ---------- */
function admMove_(u, d) {
  var keys = (Array.isArray(d.keys) ? d.keys : [d.key]).filter(Boolean).map(String).slice(0, ADMIN_MANY);
  var tn = teacherExact_(d.teacher), time = groupName_(d.group), items, list;
  if (!tn) return { ok: false, reason: "teacher" };
  if (!time) return { ok: false, reason: "group" };
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var sh = book_().getSheetByName(STUDENTS_SHEET); list = admRows_(sh, keys);
    if (!list.length) return { ok: false, reason: "not_found" };
    list.forEach(function (x) { setFields_(sh, x, { "учитель": tn, "время": time }, u.id); finClear_(String(x.r[9]), tn); });
    // Оплата закончилась давно: в новой группе ученика не было бы видно. Ставим «Продолжает» на 7 дней
    var c = admCtx_(), late = list.filter(function (x) { return admChk_(x.r, c) === null; });
    late.forEach(function (x) { finishRow_(x.r, tn, u, true, false); });
    items = admFresh_(sh, list);
  } finally { lock.releaseLock(); }
  console.log("Админ " + u.id + " перевёл: " + keys.join(", ") + " → " + tn + ", " + time);
  return { ok: true, items: items, teacher: tn, group: time, told: Number(d.tell) ? tellMove_(list, tn, time, true, u) : null };
}

/** Сообщить в боте: ученикам о новой группе, преподавателю о новых учениках. Возвращает { s: ученикам, t: преподавателю }. */
function tellMove_(list, tn, time, students, u) {
  var subs = subsMap_(), res = { s: 0, t: 0 };
  if (students) list.forEach(function (x) {
    var id = String(x.r[10] || "").trim(); if (!/^\d+$/.test(id)) return;
    var uz = subs[id] && subs[id].lang ? subs[id].lang == "uz" : /узб/i.test(String(x.r[6]));
    if (tg_("sendMessage", { chat_id: id, text: uz ? "Sizning guruhingiz oʻzgardi.\nOʻqituvchi: " + tn + "\nVaqti: " + time : "Ваша группа изменилась.\nПреподаватель: " + tn + "\nВремя: " + time }).ok) res.s++;
  });
  var t = teachersSheet_().getDataRange().getValues().slice(1).filter(function (r) { return low_(r[0]) == low_(tn); })[0], tid = t ? String(t[2] || "").trim() : "";
  if (/^\d+$/.test(tid) && tid != String(u.id)) {
    var tu = subs[tid] && subs[tid].lang == "uz";
    var names = list.map(function (x) { return "• " + x.r[0] + (x.r[1] ? ", +" + String(x.r[1]).split(/,\s*/)[0] : ""); }).join("\n");
    if (tg_("sendMessage", { chat_id: tid, text: (tu ? time + " guruhingizda yangi oʻquvchi:\n" : "Новые ученики в вашей группе " + time + ":\n") + names }).ok) res.t = 1;
  }
  return res;
}

/* ---------- Продолжает / закончил ---------- */
/** Снять отметку «Закончил» у этого учителя. */
function finClear_(id, tn) {
  var fs = finSheet_(), all = fs.getDataRange().getValues();
  for (var r = all.length - 1; r >= 1; r--) if (String(all[r][0]) == id && low_(all[r][2]) == low_(tn)) fs.deleteRow(r + 1);
}
function admFin_(u, d) {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var sh = book_().getSheetByName(STUDENTS_SHEET), x = admRows_(sh, [d.key])[0];
    if (!x) return { ok: false, reason: "not_found" };
    var tn = String(x.r[3]).trim(), cont = d.action == "acont";
    if (!tn) return { ok: false, reason: "teacher" };
    if (cont) finClear_(String(x.r[9]), tn);
    finishRow_(x.r, tn, u, cont, Number(d.undo));
    return { ok: true, items: admFresh_(sh, [x]) };
  } finally { lock.releaseLock(); }
}

/* ---------- Правка имени, телефона и даты оплаты ---------- */
function admEdit_(u, d) {
  if (d.role == "t") return admTeacherPhone_(u, d);
  var name = String(d.name || "").replace(/\s+/g, " ").trim().slice(0, 80), phone = normPhone_(d.phone), to = String(d.to || "").trim();
  if (name.length < 2) return { ok: false, reason: "name" };
  if (!/^998\d{9}$/.test(phone)) return { ok: false, reason: "phone" };
  if (to && !/^20\d\d-\d\d-\d\d$/.test(to)) return { ok: false, reason: "date" };
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var sh = book_().getSheetByName(STUDENTS_SHEET), x = admRows_(sh, [d.key])[0];
    if (!x) return { ok: false, reason: "not_found" };
    var phones = String(x.r[1]).split(/,\s*/).filter(String), old = phones[0] || "";
    if (phones.indexOf(phone) < 0) {
      var dup = admFindPhone_(phone);
      if (dup) return { ok: false, reason: "exists", who: dup.who, key: dup.key, role: dup.role };
      phones[0] = phone;
    }
    setFields_(sh, x, { "имя": name, "телефон": phones.join(", "), "оплачено до": to }, u.id);
    if (old && old != phones[0] && x.r[10]) { x.r[10] = ""; sh.getRange(x.n, 11, 1, 2).setValues([["", ""]]); }   // номер сменился: пусть войдёт заново уже с новым
    return { ok: true, items: admFresh_(sh, [x]) };
  } finally { lock.releaseLock(); }
}

/** Номер преподавателя: по нему он входит. Сменился номер — старый вход снимаем. */
function admTeacherPhone_(u, d) {
  var phone = normPhone_(d.phone), lock, tg = "";
  if (!/^998\d{9}$/.test(phone)) return { ok: false, reason: "phone" };
  lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var ts = teachersSheet_(), data = ts.getDataRange().getValues(), row = -1;
    for (var i = 1; i < data.length; i++) if (low_(data[i][0]) == low_(d.key)) { row = i; break; }
    if (row < 0) return { ok: false, reason: "teacher" };
    if (normPhone_(data[row][1]) == phone) return { ok: true, phone: phone };
    var dup = admFindPhone_(phone);
    if (dup) return { ok: false, reason: "exists", who: dup.who, key: dup.key, role: dup.role };
    if (String(data[row][2] || "") == String(u.id)) return { ok: false, reason: "self" };   // свой номер сменить можно только в таблице, иначе админ потеряет вход
    tg = String(data[row][2] || "");
    ts.getRange(row + 1, 2, 1, 3).setNumberFormat("@").setValues([[phone, "", ""]]);
  } finally { lock.releaseLock(); }
  if (tg) CacheService.getScriptCache().remove("mb_" + tg);
  console.log("Админ " + u.id + " сменил номер преподавателя " + d.key);
  return { ok: true, phone: phone };
}

/** Удалить ученика, добавленного вручную. Ученики из amoCRM не удаляются: им можно закрыть вход. */
function admDel_(u, d) {
  var lock = LockService.getScriptLock(), tg = ""; lock.waitLock(30000);
  try {
    var sh = book_().getSheetByName(STUDENTS_SHEET), x = admRows_(sh, [d.key])[0];
    if (!x) return { ok: false, reason: "not_found" };
    if (!isManual_(x.r)) return { ok: false, reason: "amo" };
    tg = String(x.r[10] || ""); sh.deleteRow(x.n);
  } finally { lock.releaseLock(); }
  if (tg) CacheService.getScriptCache().remove("mb_" + tg);
  console.log("Админ " + u.id + " удалил добавленного вручную: " + d.key);
  return { ok: true, gone: String(d.key) };
}

/* ---------- Обновление из amoCRM (вызывает syncStudents) ---------- */
/** rows — строки, только что собранные из amoCRM. Накладывает правки админа и забывает устаревшие. */
function applyEdits_(rows) {
  var sh = editsSheet_(), data = sh.getDataRange().getValues(), idx = {}, keep = [];
  rows.forEach(function (r) { idx[String(r[9])] = r; });
  data.slice(1).forEach(function (e) {
    var c = EDIT_COL[String(e[2])], r = idx[String(e[0])];
    if (c === undefined) return;
    if (!r) { keep.push(e); return; }                    // сейчас нет в amoCRM: правка подождёт
    if (sameVal_(r[c], e[4]) || !sameVal_(r[c], e[3])) return;   // amoCRM догнала или там уже другое значение: действует amoCRM
    r[c] = c == 8 ? sdate_(e[4]) : String(e[4]);
    if (c == 8) r[7] = r[8] ? monthBefore_(r[8]) : "";
    keep.push(e);
  });
  if (keep.length == data.length - 1) return;
  for (var i = data.length; i > keep.length + 1; i--) sh.deleteRow(i);
  if (keep.length) sh.getRange(2, 1, keep.length, 7).setNumberFormat("@").setValues(keep.map(function (e) { return e.slice(0, 7).map(function (v, k) { return k == 5 ? String(v) : cell_(sdate_(v)); }); }));
}

/** Ученик был добавлен вручную, а теперь появился в amoCRM: переносим его группу, оплату и отметки на строку из amoCRM. */
function adoptManual_(old, r) {
  var id = String(r[9]);
  ["учитель", "время", "оплачено до"].forEach(function (f) { var c = EDIT_COL[f], v = sdate_(old[c]); if (v && !sdate_(r[c])) editSave_(id, String(r[0]), f, "", v, "вручную"); });
  var was = String(old[9]).trim(); if (!was) return;
  [[attSheet_(), 4], [contSheet_(), 1], [finSheet_(), 1]].forEach(function (p) {
    p[0].getDataRange().getValues().forEach(function (a, i) { if (i && String(a[p[1] - 1]) == was) p[0].getRange(i + 1, p[1]).setValue(id); });
  });
}

/** Проверка на настоящей таблице: запустить в редакторе. Создаёт вымышленного ученика, проводит через все действия и удаляет. Никому не пишет. */
function testAdmin() {
  var u = { id: "0" }, ts = teacherNames_(), ph = "998000000001", ph2 = "998000000002", out = [], key = "", id = "test-" + Date.now();
  var ok = function (n, v) { out.push((v ? "✓ " : "✗ ") + n); };
  try {
    var r = admAdd_(u, { name: "ТЕСТ Проверка", phone: ph, teacher: ts[0], group: "7" }); key = r.key;
    ok("добавить", r.ok && r.items[0].g == "07:00" && r.items[0].now);
    ok("номер уже есть", admAdd_(u, { name: "ТЕСТ", phone: ph, teacher: ts[0], group: "7" }).reason == "exists");
    r = admMove_(u, { keys: [key], teacher: ts[1] || ts[0], group: "07:30" });
    ok("перевести", r.ok && r.items[0].t == (ts[1] || ts[0]) && r.items[0].g == "07:30");
    r = admEdit_(u, { key: key, name: "ТЕСТ Другое имя", phone: ph2, to: addDays_(today_(), -30) });
    ok("исправить", r.ok && r.items[0].ph == ph2 && !r.items[0].now);
    ok("продолжает", admFin_(u, { action: "acont", key: key }).items[0].now == 1);
    admFin_(u, { action: "acont", key: key, undo: 1 });
    ok("закончил", admFin_(u, { action: "afin", key: key }).items[0].now == 0);
    admFin_(u, { action: "afin", key: key, undo: 1 });
    editSave_(id, "ТЕСТ", "время", "08:00", "09:00", u.id);
    var has = function () { return editsSheet_().getDataRange().getValues().filter(function (e) { return String(e[0]) == id; }); }, e = has()[0];
    ok("запомнить правку", e && sdate_(e[3]) == "08:00" && sdate_(e[4]) == "09:00");
    editSave_(id, "ТЕСТ", "время", "08:00", "08:00", u.id); ok("забыть правку", !has().length);
    var t0 = Date.now(), n = admList_().list.length; ok("список: " + n + " строк за " + (Date.now() - t0) / 1000 + " с", n > 0);
  } catch (err) { out.push("✗ " + err); }
  if (key) ok("удалить", admDel_(u, { key: key }).ok && !admFindPhone_(ph) && !admFindPhone_(ph2));
  console.log(out.join("\n"));
  return out;
}
