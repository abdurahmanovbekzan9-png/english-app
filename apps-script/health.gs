/* ===== Самопроверка бота (файл health.gs) =====
 *
 * Раз в час проверяет:
 *  • оба бота подключены к этому скрипту, и у них не копятся сообщения без ответа;
 *  • страница приложения и сервер упражнений отвечают;
 *  • amoCRM принимает ключ;
 *  • автоматические запуски на месте, вечерние сообщения и список на продление сегодня ушли;
 *  • в коде за последний час не было ошибок (noteError_ вызывают bot, league, cabinet и leads).
 *
 * Если что-то сломалось, пишет админам (ADMIN_IDS) один раз. Когда починилось, тоже один раз.
 * Если Telegram не принимает и само предупреждение, запуск завершается ошибкой: тогда письмо о сбое присылает Google.
 * Не увидит только одно: если перестал работать сам Google Apps Script.
 *
 * Установка: добавить файл. Запуск включает setupBotLang (bot.gs).
 * Проверка без отправки: testHealth покажет в журнале, что не так.
 */

var HEALTH_JOBS = { diagReminders: "напоминания о диагностике", dailyStudents: "вечерние сообщения", dailyRenew: "продление", dailyReport: "вечерний отчёт", syncStudents: "обновление из amoCRM" };
var HEALTH_PENDING = 30;   // столько сообщений без ответа уже считаем поломкой
var HEALTH_ERRORS = 3;     // столько ошибок в коде за час уже считаем поломкой (срочные — с первой)

function setupHealth() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() == "healthCheck") ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger("healthCheck").timeBased().everyHours(1).create();
  console.log("Самопроверка включена: каждый час, о поломке напишу админам");
}

/** Ошибка в коде: копим за час, healthCheck прочитает. urgent — сообщить даже об одной (например, заявка не ушла в amoCRM). */
function noteError_(where, err, urgent) {
  try {
    var c = CacheService.getScriptCache(), e = JSON.parse(c.get("herr") || "null") || { n: 0, u: 0, m: "" };
    e.n++; if (urgent) e.u++;
    if (urgent || !e.u) e.m = where + ": " + String(err).slice(0, 160);
    c.put("herr", JSON.stringify(e), 7200);
  } catch (x) {}
}

function healthGet_(url, opt) {
  try {
    var r = UrlFetchApp.fetch(url, Object.assign({ muteHttpExceptions: true }, opt || {}));
    return { code: r.getResponseCode(), text: r.getContentText() };
  } catch (e) { return { code: 0, text: String(e).slice(0, 100) }; }
}

/** Список поломок: [{ k: код, t: текст }]. */
function healthList_(now) {
  var p = PropertiesService.getScriptProperties(), out = [], bad = function (k, t) { out.push({ k: k, t: t }); };
  var exec = p.getProperty("EXEC_URL") || DEFAULT_EXEC_URL, keys = botKeys_();

  [["main", keys.main, "@" + MAIN_BOT_USERNAME], ["old", keys.old, "старый бот"]].forEach(function (b) {
    if (!b[1]) return;
    var r; try { r = tgRaw_(b[1], "getWebhookInfo", {}); } catch (e) { r = { ok: false, description: "нет связи" }; }
    if (!r.ok) return bad("bot_" + b[0], b[2] + " не отвечает: " + (r.error_code == 401 ? "токен больше не подходит, вставьте новый в «Свойства скрипта»" : r.description || "нет связи с Telegram"));
    var w = r.result || {}, u = String(w.url || "");
    if (u.indexOf(exec) != 0 || u.indexOf("&b=" + b[0]) < 0) bad("bot_" + b[0], b[2] + " отключён от сервера. Запустите setupBotLang в файле bot");
    else if (Number(w.pending_update_count) > HEALTH_PENDING) bad("bot_" + b[0], b[2] + " не успевает отвечать, ждут ответа сообщений: " + w.pending_update_count);
    else if (Number(w.pending_update_count) > 0 && Date.now() / 1000 - Number(w.last_error_date || 0) < 1800) bad("bot_" + b[0], b[2] + " не принимает сообщения, Telegram пишет: " + w.last_error_message);
  });

  var page = healthGet_(appUrl_(""));
  if (page.code != 200 || page.text.indexOf('id="app"') < 0) bad("page", "Приложение не открывается (код " + page.code + ")");
  var srv = healthGet_(exec + "?action=content"), n = 0;
  try { n = JSON.parse(srv.text).sentences.length; } catch (e) {}
  if (!n) bad("server", "Сервер приложения не отвечает (код " + srv.code + "). Проверьте развёртывание");

  if (p.getProperty("AMO_DOMAIN") && p.getProperty("AMO_TOKEN")) {
    var b = amoBase_(), a = healthGet_(b.url + "account", { headers: b.h });
    if (a.code == 401 || a.code == 403) bad("amo", "amoCRM не принимает ключ. Новые заявки туда не попадают, нужен новый AMO_TOKEN");
    else if (!a.code || a.code >= 500) bad("amo", "amoCRM не отвечает (код " + a.code + ")");
  }

  var have = {}; ScriptApp.getProjectTriggers().forEach(function (t) { have[t.getHandlerFunction()] = 1; });
  var miss = Object.keys(HEALTH_JOBS).filter(function (f) { return !have[f]; });
  if (miss.length) bad("jobs", "Выключены автоматические запуски: " + miss.map(function (f) { return HEALTH_JOBS[f]; }).join(", ") + ". Запустите setupBotLang" + (miss.indexOf("syncStudents") >= 0 ? " и setupCabinet" : ""));

  var h = tashParts_(now || new Date()).hh, d = sdate_(now || new Date());
  if (have.dailyStudents && h >= REMIND_HOUR + 2 && p.getProperty("LAST_DAILY") != d) bad("daily", "Вечерние сообщения сегодня не ушли");
  if (have.dailyRenew && h >= RENEW_HOUR + 2 && p.getProperty("LAST_RENEW_RUN") != d) bad("renew", "Список на продление сегодня не ушёл");
  if (have.dailyReport && DAY_REPORT && h >= REPORT_HOUR + 1 && p.getProperty("LAST_REPORT") != d) bad("report", "Вечерний отчёт сегодня не ушёл");
  return out;
}

function healthCheck() {
  var p = PropertiesService.getScriptProperties(), list = healthList_();
  if (list.length) { Utilities.sleep(20000); var again = healthList_().map(function (x) { return x.k; }); list = list.filter(function (x) { return again.indexOf(x.k) >= 0; }); }   // короткий обрыв связи — не поломка

  var told = {}; try { told = JSON.parse(p.getProperty("HEALTH_TOLD") || "{}"); } catch (e) {}
  var now = {}; list.forEach(function (x) { now[x.k] = x.t; });
  var fresh = list.filter(function (x) { return !told[x.k]; }).map(function (x) { return x.t; });
  var fixed = Object.keys(told).filter(function (k) { return !now[k] && k != "daily" && k != "renew" && k != "report"; }).map(function (k) { return told[k]; });

  var c = CacheService.getScriptCache(), e = JSON.parse(c.get("herr") || "null");
  if (e && (e.u || e.n >= HEALTH_ERRORS)) { fresh.push("Ошибки в коде за последний час: " + e.n + ". Последняя: " + e.m); }
  if (e) c.remove("herr");

  p.setProperty("HEALTH_TOLD", JSON.stringify(now));
  if (fresh.length) adminSay_("⚠️ Бот: нужна ваша помощь\n\n• " + fresh.join("\n• "));
  if (fixed.length) adminSay_("✅ Снова работает. Была поломка:\n\n• " + fixed.join("\n• "));
}

/** Сообщение админам: от главного бота, если не вышло — от старого. */
function adminSay_(text, extra) {   // extra — кнопки, без звука и т. п.
  var k = botKeys_(), sent = 0;
  String(PropertiesService.getScriptProperties().getProperty("ADMIN_IDS") || "").split(/[,;\s]+/).filter(String).forEach(function (id) {
    [k.main, k.old].some(function (token) {
      if (!token) return false;
      var r; try { r = tgRaw_(token, "sendMessage", Object.assign({ chat_id: id, text: text }, extra || {})); } catch (e) { r = { ok: false }; }
      if (r.ok) sent++;
      return r.ok;
    });
  });
  if (!sent) throw new Error("Не удалось написать админам. " + text);   // письмо о сбое пришлёт Google
}

function testHealth() {
  var l = healthList_();
  console.log(l.length ? "Поломки:\n• " + l.map(function (x) { return x.t; }).join("\n• ") : "Всё работает");
  var k = botKeys_();
  [k.main, k.old].forEach(function (t, i) { if (!t) return; var w = tgRaw_(t, "getWebhookInfo", {}).result || {}; console.log((i ? "Старый" : "Главный") + " бот: ждут ответа " + (w.pending_update_count || 0) + ", последняя ошибка Telegram: " + (w.last_error_message || "нет")); });
}
