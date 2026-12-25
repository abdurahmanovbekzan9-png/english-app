/* ===== Ежедневные сообщения ученикам и напоминание о продлении (файл daily.gs) =====
 *
 * Что делает:
 *  • dailyStudents, каждый вечер после 20:00: одно сообщение тем, кто сегодня ещё не занимался.
 *      Был урок сегодня или вчера и учитель выбрал тему → «закрепите тему, 5 предложений».
 *      Пропустил урок → «группа прошла тему …, посмотрите 5 предложений».
 *      Урока не было → «план на день: глава, 10 слов, 5 предложений».
 *      Занимался недавно (до 7 дней назад) — пишем каждый день, до 30 дней — раз в неделю, дольше — не беспокоим.
 *      Под сообщением кнопка «Не напоминать»: колонка «Напоминания» на листе «Подписчики».
 *      В воскресенье вместо этого — итог недели: сколько дней, слов, предложений и глав (лист «Неделя»).
 *  • dailyRenew, каждый день после 11:00: у кого оплата заканчивается через RENEW_DAYS дней,
 *      тому сообщение с кнопкой «Хочу продолжить», а в чат заявок общий список для колл-центра.
 *  • lastLesson_ — тема последнего урока группы для приложения (вызывает cabinet.gs).
 *
 * Установка: добавить файл. Запуски включает setupBotLang (bot.gs), отдельно ничего запускать не нужно.
 * Проверка без отправки: функции testDaily и testRenew покажут в журнале, кому и что ушло бы.
 */

var REMIND_HOUR = 20;        // час вечернего напоминания (Ташкент)
var RENEW_HOUR = 11;         // час напоминания о продлении
var RENEW_DAYS = 5;          // за сколько дней до конца оплаты
var RENEW_STUDENT = true;    // писать самому ученику о конце оплаты; false — только список в чат заявок
var SUBS_REMIND_COL = 8;     // колонка «Напоминания» на листе «Подписчики»

/* Темы, по которым в приложении есть упражнения (те же правила, что поле re в topics.js) */
var TOPIC_HAS = [/^Местоимения/, /Приветствие|благодарность/, /^To be/, /Is VS Does/i, /Как задавать вопросы|Специальные вопросы/, /^Present Continuous/, /Present Simple/,
  /Глаголы состояния/, /Неправильные глаголы/, /^Past Simple/, /Present Perfect Continuous/, /Simple VS Perfect/i, /^Present Perfect \(|Вопрос ever/, /Предлоги места/, /Артикли/,
  /Much, many/i, /Will VS Gonna/i, /^Future Simple/, /Просьба и отказ/, /Базовые времена|5 tenses|Все времена|All Tenses/i, /^Gonna/i, /Предлоги времени/, /Some \/ Any/i, /There is/i,
  /[Сс]равнительные/, /Косвенные вопросы/, /Modal/i, /Наречия/, /It takes/i, /Passive/i, /Отель|Аэропорт|Таможня/, /Complex Object|Я видел/i, /Мне помыли/, /If \/ When/i,
  /^Past Continuous/, /Used to/i, /Gerund/i, /Фразовые/, /Разговорные фразы/, /Conditional 2/i, /Conditional 3/i, /^Past Perfect/i, /Say, Tell/i, /Future in the Past/i];
function topicHas_(t) { return TOPIC_HAS.some(function (re) { return re.test(String(t)); }); }
/** «Present Perfect (19)» → «Present Perfect»: номера страниц ученику не нужны. */
function topicName_(t) { return String(t || "").replace(/\s*\([\d,\s]+\)/g, "").replace(/\s+\d+-\d+ дня$/, "").trim(); }

var DTX = {
  ru: {
    hi: "Добрый вечер{name}!",
    came: "Тема вашего урока: <b>{topic}</b>. Закрепите её сегодня: 5 предложений, это 5 минут. По желанию.",
    came0: "Тема вашего урока: <b>{topic}</b>. Чтобы легче запомнить, почитайте книгу или повторите слова. По желанию.",
    miss: "{when} вас не было на уроке. Группа прошла тему <b>{topic}</b>. Посмотрите 5 предложений по ней, чтобы легче было догнать.",
    miss0: "{when} вас не было на уроке. Группа прошла тему <b>{topic}</b>. Спросите о ней преподавателя на следующем занятии.",
    plan: "Есть пять свободных минут? Повторите слова или почитайте книгу. Это по желанию, не домашнее задание.",
    back: "Если захочется вернуться к английскому: 10 слов займут 5 минут, а книга открыта на том же месте.",
    today: "Сегодня", yday: "Вчера",
    bTopic: "Начать тему", bPlan: "Открыть приложение", bOff: "Не напоминать",
    off: "Хорошо, больше не напоминаем. Включить снова можно кнопкой ниже.", bOn: "Включить напоминания", on: "Напоминания включены.",
    renew: "Здравствуйте{name}! Ваш курс оплачен до <b>{to}</b>. Хотите продолжить обучение? Нажмите кнопку, и мы перезвоним.",
    bRenew: "Хочу продолжить", bCall: "Позвонить",
    renewOk: "Спасибо! Передали вашу просьбу, скоро перезвоним. Наш номер: {phone}"
  },
  uz: {
    hi: "Xayrli kech{name}!",
    came: "Darsingiz mavzusi: <b>{topic}</b>. Uni bugun mustahkamlang: 5 ta gap, 5 daqiqa. Ixtiyoriy.",
    came0: "Darsingiz mavzusi: <b>{topic}</b>. Eslab qolish oson boʻlishi uchun kitob oʻqing yoki soʻzlarni takrorlang. Ixtiyoriy.",
    miss: "{when} darsda boʻlmadingiz. Guruh <b>{topic}</b> mavzusini oʻtdi. Yetib olish oson boʻlishi uchun shu mavzudagi 5 ta gapni koʻring.",
    miss0: "{when} darsda boʻlmadingiz. Guruh <b>{topic}</b> mavzusini oʻtdi. Keyingi darsda oʻqituvchidan soʻrang.",
    plan: "Besh daqiqa boʻsh vaqtingiz bormi? Soʻzlarni takrorlang yoki kitob oʻqing. Bu ixtiyoriy, uy vazifasi emas.",
    back: "Ingliz tiliga qaytgingiz kelsa: 10 ta soʻz 5 daqiqa oladi, kitob esa toʻxtagan joyingizda ochiq turibdi.",
    today: "Bugun", yday: "Kecha",
    bTopic: "Mavzuni boshlash", bPlan: "Ilovani ochish", bOff: "Eslatmang",
    off: "Yaxshi, endi eslatmaymiz. Quyidagi tugma bilan qayta yoqishingiz mumkin.", bOn: "Eslatmalarni yoqish", on: "Eslatmalar yoqildi.",
    renew: "Assalomu alaykum{name}! Kursingiz <b>{to}</b> gacha toʻlangan. Oʻqishni davom ettirmoqchimisiz? Tugmani bosing, biz qoʻngʻiroq qilamiz.",
    bRenew: "Davom ettirmoqchiman", bCall: "Qoʻngʻiroq",
    renewOk: "Rahmat! Soʻrovingizni yetkazdik, tez orada qoʻngʻiroq qilamiz. Raqamimiz: {phone}"
  }
};
function dtx_(lang, k, v) { var s = (DTX[lang] || DTX.ru)[k]; v = v || {}; if (!v.phone) v.phone = PHONE; return s.replace(/\{(\w+)\}/g, function (m, x) { return v[x] != null ? v[x] : m; }); }

/** Включает оба ежедневных запуска. Повторный запуск не создаёт дублей. Старое напоминание на 18:00 убирается. */
function setupDaily() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (["dailyReminders", "dailyStudents", "dailyRenew"].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("dailyStudents").timeBased().everyDays(1).atHour(REMIND_HOUR).inTimezone("Asia/Tashkent").create();
  ScriptApp.newTrigger("dailyRenew").timeBased().everyDays(1).atHour(RENEW_HOUR).inTimezone("Asia/Tashkent").create();
  console.log("Ежедневные сообщения включены: напоминания после " + REMIND_HOUR + ":00, продление после " + RENEW_HOUR + ":00");
}

/** Один раз в день, даже если запусков оказалось два. */
function onceToday_(key) {
  var p = PropertiesService.getScriptProperties(), lock = LockService.getScriptLock(), d = today_();
  if (!lock.tryLock(10000)) return false;
  try { if (p.getProperty(key) == d) return false; p.setProperty(key, d); return true; } finally { lock.releaseLock(); }
}

/** Подписчики: ID → { name, lang, off } */
function subsMap_() {
  var sh = book_().getSheetByName(SUBS_SHEET), m = {};
  if (!sh || sh.getLastRow() < 2) return m;
  sh.getRange(2, 1, sh.getLastRow() - 1, SUBS_REMIND_COL).getValues().forEach(function (r) {
    m[String(r[0])] = { name: String(r[1] || "").trim().split(/\s+/)[0], lang: r[3] == "uz" || r[3] == "ru" ? r[3] : "", off: /^нет$/i.test(String(r[SUBS_REMIND_COL - 1]).trim()) };
  });
  return m;
}

/** Когда человек последний раз занимался: по упражнениям («Results») и по очкам («Лига»). ID → дата ГГГГ-ММ-ДД */
function lastActive_() {
  var m = {}, put = function (id, v) { if (!(v instanceof Date)) return; var d = sdate_(v); if (!m[id] || d > m[id]) m[id] = d; };
  var rs = book_().getSheetByName("Results");
  if (rs && rs.getLastRow() > 1) rs.getRange(2, 1, rs.getLastRow() - 1, 2).getValues().forEach(function (r) { put(String(r[1]), r[0]); });
  leagueSheet_().getDataRange().getValues().slice(1).forEach(function (r) { put(String(r[0]), r[6]); });
  return m;
}

/** Последний уже закончившийся урок группы с выбранной темой: { d, topic, came } или null.
 *  row — строка листа «Студенты»; lessons и att — строки листов «Уроки» и «Посещаемость» (без заголовка). */
function lastLesson_(row, lessons, att, now) {
  var low = function (v) { return String(v || "").trim().toLowerCase(); };
  var tn = low(row[3]), tm = String(row[4] || "").trim(), cid = String(row[9]), best = null;
  if (!tn || !tm) return null;
  var t = tashParts_(now || new Date()), today = t.y + "-" + pad_(t.m + 1) + "-" + pad_(t.d), mins = t.hh * 60 + t.mm;
  lessons.forEach(function (l) {
    var d = sdate_(l[0]), topic = String(l[5] || "").replace(/^'/, "").trim();
    if (!topic || low(l[1]) != tn || String(l[2]).trim() != tm || d > today) return;
    if (d == today) {   // тему выбирают заранее: урок ещё не закончился — рано
      var m = tm.match(/(\d{1,2})[:.](\d\d)/);
      if (!m || Number(m[1]) * 60 + Number(m[2]) + (Number(l[4]) || 1) * 60 > mins) return;
    }
    if (!best || d > best.d) best = { d: d, topic: topic, came: null };
  });
  if (!best) return null;
  att.forEach(function (a) { if (String(a[3]) == cid && sdate_(a[0]) == best.d) best.came = Number(a[5]) ? 1 : 0; });
  return best;
}

/** Действующие ученики с Telegram: строки листа «Студенты». */
function activeStudents_() {
  var sh = book_().getSheetByName(STUDENTS_SHEET), seen = {};
  return (sh ? sh.getDataRange().getValues().slice(1) : []).filter(function (r) {
    var id = String(r[10] || "").trim();
    if (!/^\d+$/.test(id) || closed_(r[15]) || !String(r[16] || "").trim() || seen[id]) return false;   // колонка «Сейчас учится»
    return seen[id] = true;
  });
}

/* ---------- Итог недели (воскресенье вечером) ---------- */
function weekStats_(now) {
  var today = sdate_(now), dow = (new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7, wk = addDays_(today, -dow), m = {};
  weekSheet_().getDataRange().getValues().slice(1).forEach(function (r) {
    if (sheetDate_(r[2]) == wk) m[String(r[0])] = { d: Number(r[3]) || 0, w: Number(r[4]) || 0, c: Number(r[5]) || 0, s: Number(r[6]) || 0, prev: Number(r[7]) || 0 };
  });
  // У кого приложение ещё старое и недели не прислало: считаем по листу «Results»
  var rs = book_().getSheetByName("Results"), days = {};
  if (rs && rs.getLastRow() > 1) rs.getRange(2, 1, rs.getLastRow() - 1, 9).getValues().forEach(function (r) {
    var id = String(r[1]), d = r[0] instanceof Date ? sdate_(r[0]) : "";
    if (!d || d < wk || d > today || m[id] && !m[id].old) return;
    var x = m[id] = m[id] || { d: 0, w: 0, c: 0, s: 0, prev: 0, old: 1 }; days[id] = days[id] || {};
    if (!days[id][d]) { days[id][d] = 1; x.d++; }
    if (Number(r[8])) x.s++;
  });
  return m;
}
function ruN_(n, a, b, c) { var x = n % 100, y = n % 10; return x > 10 && x < 20 ? c : y == 1 ? a : y > 1 && y < 5 ? b : c; }
function weekText_(lang, name, x) {
  var uz = lang == "uz", l = [dtx_(lang, "hi", { name: name }), "", "<b>" + (uz ? "Haftangiz yakuni" : "Ваша неделя") + "</b>"];
  l.push("📅 " + (uz ? x.d + " kun shugʻullandingiz" : "Занимались " + x.d + " " + ruN_(x.d, "день", "дня", "дней")));
  if (x.w) l.push("🔤 " + (uz ? x.w + " ta soʻz takrorladingiz" : "Повторили " + x.w + " " + ruN_(x.w, "слово", "слова", "слов")));
  if (x.s) l.push("🧩 " + (uz ? x.s + " ta gap tuzdingiz" : "Собрали " + x.s + " " + ruN_(x.s, "предложение", "предложения", "предложений")));
  if (x.c) l.push("📖 " + (uz ? x.c + " ta bob oʻqidingiz" : "Прочитали " + x.c + " " + ruN_(x.c, "главу", "главы", "глав")));
  if (x.prev && x.d > x.prev) l.push("", uz ? "Oʻtgan haftadagidan koʻproq. Shunday davom eting!" : "Это больше, чем на прошлой неделе. Так держать!");
  return l.join("\n");
}

/** Сообщения на сегодня: [{ id, lang, payload }] */
function dailyPlan_(now) {
  now = now || new Date();
  var today = sdate_(now), yday = addDays_(today, -1), subs = subsMap_(), act = lastActive_(), out = [];
  var lessons = lessonsSheet_().getDataRange().getValues().slice(1), att = attSheet_().getDataRange().getValues().slice(1);
  var week = new Date(today + "T00:00:00Z").getUTCDay() == 0 ? weekStats_(now) : {};
  activeStudents_().forEach(function (r) {
    var id = String(r[10]).trim(), s = subs[id] || { name: "", lang: "", off: false };
    if (s.off) return;
    var lang = s.lang || (/узб/i.test(String(r[6])) ? "uz" : "ru"), W = week[id];
    if (W && W.w + W.s + W.c > 0) {
      out.push({ id: id, payload: { chat_id: id, parse_mode: "HTML", text: weekText_(lang, s.name ? ", " + escapeHtml_(s.name) : "", W), reply_markup: { inline_keyboard: [
        [{ text: dtx_(lang, "bPlan"), web_app: { url: appUrl_(lang) + "&go=plan" } }], [{ text: dtx_(lang, "bOff"), callback_data: "rem:off" }]] } } });
      return;
    }
    if (act[id] == today) return;
    var L = lastLesson_(r, lessons, att, now);
    if (L && L.d < yday) L = null;
    var gap = act[id] ? Math.round((new Date(today + "T00:00:00Z") - new Date(act[id] + "T00:00:00Z")) / 864e5) : -1, key, go = "plan", v = { name: s.name ? ", " + escapeHtml_(s.name) : "" };
    if (L) {
      var has = topicHas_(L.topic);
      v.topic = escapeHtml_(topicName_(L.topic)); v.when = dtx_(lang, L.d == today ? "today" : "yday");
      key = (L.came === 0 ? "miss" : "came") + (has ? "" : "0"); if (has) go = "topic";
    } else if (gap > 0 && gap <= 7) key = "plan";
    else if (gap > 7 && gap <= 30 && gap % 7 == 0) { key = "back"; }
    else return;   // ни разу не занимался или давно ушёл — не беспокоим
    out.push({ id: id, payload: { chat_id: id, parse_mode: "HTML", text: dtx_(lang, "hi", v) + "\n" + dtx_(lang, key, v), reply_markup: { inline_keyboard: [
      [{ text: dtx_(lang, go == "topic" ? "bTopic" : "bPlan"), web_app: { url: appUrl_(lang) + "&go=" + go } }], [{ text: dtx_(lang, "bOff"), callback_data: "rem:off" }]] } } });
  });
  return out;
}

function dailyStudents() {
  if (!onceToday_("LAST_DAILY")) return;
  var list = dailyPlan_(), res = tgBatch_(list.map(function (x) { return x.payload; }));
  console.log("Вечерние напоминания: отправлено " + res.ok + " из " + list.length);
}
function testDaily() { var l = dailyPlan_(); console.log("Сегодня ушло бы сообщений: " + l.length + "\n" + l.slice(0, 20).map(function (x) { return x.id + ": " + x.payload.text.replace(/\n/g, " "); }).join("\n")); }

/** Отправка пачками по 25 в секунду. Кому новый бот написать не может (не открывал его) — пробуем со старого. */
function tgBatch_(payloads) {
  var k = botKeys_(), ok = 0, again = [];
  var run = function (token, list, last) {
    for (var i = 0; i < list.length; i += 25) {
      var part = list.slice(i, i + 25);
      UrlFetchApp.fetchAll(part.map(function (p) { return { url: "https://api.telegram.org/bot" + token + "/sendMessage", method: "post", contentType: "application/json", payload: JSON.stringify(p), muteHttpExceptions: true }; }))
        .forEach(function (r, j) { var t = {}; try { t = JSON.parse(r.getContentText()); } catch (e) {} if (t.ok) ok++; else if (!last && noChat_(t)) again.push(part[j]); });
      if (i + 25 < list.length) Utilities.sleep(1100);
    }
  };
  run(k.main, payloads, !k.old);
  if (again.length) run(k.old, again, true);
  return { ok: ok };
}

/* ---------- Продление ---------- */
/** У кого оплата заканчивается ровно через RENEW_DAYS дней (если вчера запуск не сработал — и вчерашние). */
function renewList_(from, to) {
  var sh = book_().getSheetByName(STUDENTS_SHEET);
  return (sh ? sh.getDataRange().getValues().slice(1) : []).filter(function (r) {
    var d = sdate_(r[8]);
    return d && d >= from && d <= to && String(r[16] || "").trim() && !closed_(r[15]);
  });
}
function dm_(d) { return d.slice(8, 10) + "." + d.slice(5, 7); }
function renewText_(rows) {
  return "🔁 Скоро заканчивается оплата (" + rows.length + ")\n\n" + rows.map(function (r) {
    return "• " + r[0] + ", до " + dm_(sdate_(r[8])) + "\n   " + (String(r[1]).split(/,\s*/)[0] ? "+" + String(r[1]).split(/,\s*/)[0].replace(/\D/g, "") : "нет номера") + ", " + (r[3] || "без учителя") + ", " + (r[4] || "—");
  }).join("\n");
}
function dailyRenew() {
  if (!onceToday_("LAST_RENEW_RUN")) return;
  var p = PropertiesService.getScriptProperties(), to = addDays_(today_(), RENEW_DAYS), last = p.getProperty("LAST_RENEW_TO") || "";
  var from = last && last < to && last >= addDays_(to, -3) ? addDays_(last, 1) : to;
  var rows = renewList_(from, to);
  p.setProperty("LAST_RENEW_TO", to);
  if (!rows.length) return;
  for (var i = 0; i < rows.length; i += 30) leagueNotify_(renewText_(rows.slice(i, i + 30)));
  if (!RENEW_STUDENT) return;
  var subs = subsMap_();
  var res = tgBatch_(rows.filter(function (r) { return /^\d+$/.test(String(r[10]).trim()); }).map(function (r) {
    var id = String(r[10]).trim(), s = subs[id] || { name: "", lang: "" }, lang = s.lang || (/узб/i.test(String(r[6])) ? "uz" : "ru");
    return { chat_id: id, parse_mode: "HTML", text: dtx_(lang, "renew", { name: s.name ? ", " + escapeHtml_(s.name) : "", to: dm_(sdate_(r[8])) }),
      reply_markup: { inline_keyboard: [[{ text: dtx_(lang, "bRenew"), callback_data: "rn:yes" }], [{ text: dtx_(lang, "bCall"), callback_data: "call" }]] } };
  }));
  console.log("Продление: в списке " + rows.length + ", сообщений ученикам " + res.ok);
}
function testRenew() { var to = addDays_(today_(), RENEW_DAYS), r = renewList_(to, to); console.log(r.length ? renewText_(r) : "Через " + RENEW_DAYS + " дней оплата ни у кого не заканчивается"); }

/** Кнопки под ежедневными сообщениями: «Не напоминать», «Включить», «Хочу продолжить». Вызывается из bot.gs. */
function handleDailyCallback_(cq) {
  var data = String(cq.data), uid = String(cq.from && cq.from.id), chat = cq.message && cq.message.chat && cq.message.chat.id, lang = botLang_(uid) || detectLang_(cq.from);
  if (data == "rem:off" || data == "rem:on") {
    var on = data == "rem:on";
    if (subsRow_(subsSheet_(), uid) < 0) saveSub_(cq.from, lang, "");
    var sh = subsSheet_(), row = subsRow_(sh, uid);
    if (!sh.getRange(1, SUBS_REMIND_COL).getValue()) sh.getRange(1, SUBS_REMIND_COL).setValue("Напоминания");
    if (row > 0) sh.getRange(row, SUBS_REMIND_COL).setValue(on ? "да" : "нет");
    tg_("answerCallbackQuery", { callback_query_id: cq.id });
    if (chat) tg_("sendMessage", { chat_id: chat, text: dtx_(lang, on ? "on" : "off"), reply_markup: on ? undefined : { inline_keyboard: [[{ text: dtx_(lang, "bOn"), callback_data: "rem:on" }]] } });
    return;
  }
  if (data == "rn:yes") {
    tg_("answerCallbackQuery", { callback_query_id: cq.id });
    var c = CacheService.getScriptCache();
    if (!c.get("rn_" + uid)) {   // не чаще раза в 6 часов, чтобы не засыпать чат
      c.put("rn_" + uid, "1", 21600);
      var st = book_().getSheetByName(STUDENTS_SHEET), r = (st ? st.getDataRange().getValues().slice(1) : []).filter(function (x) { return String(x[10]).trim() == uid; })[0];
      if (r) leagueNotify_("✅ Хочет продолжить обучение, перезвоните\n\n" + r[0] + "\n+" + String(r[1]).split(/,\s*/)[0].replace(/\D/g, "") + "\nОплачено до " + (sdate_(r[8]) ? dm_(sdate_(r[8])) : "—") + ", " + (r[3] || "—") + ", " + (r[4] || "—"));
    }
    if (chat) tg_("sendMessage", { chat_id: chat, text: dtx_(lang, "renewOk") });
  }
}
