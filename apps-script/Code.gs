/* ===== English Trainer: мозг бота ===== */
const SS = SpreadsheetApp.getActiveSpreadsheet();
const PROP = PropertiesService.getScriptProperties();
const tok = () => PROP.getProperty("BOT_TOKEN") || "";

const SPEAK = [
["A1","О себе","What is your name?"],["A1","О себе","Where are you from?"],["A1","О себе","How old are you?"],["A1","О себе","What do you do?"],["A2","О себе","Do you have brothers or sisters?"],["A2","О себе","What do you like to do after work or school?"],
["A1","Распорядок дня","What time do you get up?"],["A1","Распорядок дня","What do you usually have for breakfast?"],["A2","Распорядок дня","Describe your typical day."],["A2","Распорядок дня","Do you prefer mornings or evenings? Why?"],["A2","Распорядок дня","How do you get to work or school?"],["B1","Распорядок дня","What do you do to relax after a busy day?"],
["A1","Еда","What is your favourite food?"],["A1","Еда","Do you like cooking?"],["A2","Еда","What did you eat yesterday?"],["A2","Еда","Describe a traditional dish from your country."],["B1","Еда","Is it better to eat at home or in a restaurant? Why?"],["B2","Еда","How has your diet changed over the years?"],
["A1","Хобби","What do you do in your free time?"],["A1","Хобби","Do you play any sports?"],["A2","Хобби","Tell me about your last weekend."],["B1","Хобби","What hobby would you like to try? Why?"],["B1","Хобби","Do people spend too much time on their phones? Why or why not?"],["B2","Хобби","How important is it to have a hobby?"],
["A1","Путешествия","Where do you want to travel?"],["A2","Путешествия","Do you like travelling by plane or by train?"],["A2","Путешествия","Tell me about your last holiday."],["B1","Путешествия","What would you do if you had a free month to travel?"],["B1","Путешествия","Is it better to travel alone or with friends?"],["B2","Путешествия","What are the pros and cons of tourism for a city?"],
["A1","Работа и учёба","What are you studying, or what do you do for work?"],["A1","Работа и учёба","Why are you learning English?"],["A2","Работа и учёба","Describe your ideal job."],["B1","Работа и учёба","What skills are most important for success today?"],["B2","Работа и учёба","Do you think remote work is better than office work?"],["B2","Работа и учёба","How will artificial intelligence change education?"]
];

/* ---------- Первичная настройка таблиц (запустить 1 раз) ---------- */
function setup() {
  const mk = (n, h) => { let s = SS.getSheetByName(n); if (!s) { s = SS.insertSheet(n); s.appendRow(h); s.getRange(1, 1, 1, h.length).setFontWeight("bold"); } return s; };
  mk("Words", ["ID ученика", "Слово", "Перевод", "Уровень", "Верно", "Ошибок", "Добавлено"]);
  mk("Profiles", ["ID ученика", "Имя", "Username", "Уровень", "Цель", "Дата регистрации"]);
  const at = mk("Attendance", ["ID ученика", "Имя", "Оплачено занятий", "Посещено", "Следующее занятие", "Комментарий", "Осталось"]);
  at.getRange("G2").setFormula('=ARRAYFORMULA(IF(A2:A="",,C2:C-D2:D))');
  if (!SS.getSheetByName("Speaking")) {
    const sp = mk("Speaking", ["id", "Уровень", "Тема", "Вопрос"]);
    const rows = SPEAK.map((r, i) => [i + 1].concat(r));
    sp.getRange(2, 1, rows.length, 4).setValues(rows);
  }
  let s = SS.getSheetByName("Students") || SS.insertSheet("Students");
  s.clear();
  s.getRange("A1").setFormula('=QUERY(Results!A2:J,"select B, max(C), count(I), sum(I) where B is not null group by B label B \'ID ученика\', max(C) \'Имя\', count(I) \'Решено\', sum(I) \'Верно\'",0)');
  s.getRange("E1").setValue("Точность %");
  s.getRange("E2").setFormula('=ARRAYFORMULA(IF(C2:C="",,ROUND(D2:D/C2:C*100)))');
  s.getRange("A1:E1").setFontWeight("bold");
}

/* ---------- Подключение бота (запустить 1 раз после setup) ---------- */
function setupBot() {
  return setupBotLang();   // старая настройка отключена: она ставила webhook без секретного слова. Всё делает setupBotLang (bot.gs)
  const url = ScriptApp.getService().getUrl();
  const app = PROP.getProperty("APP_URL");
  api("setWebhook", { url: url, allowed_updates: ["message", "callback_query"] });
  api("setMyCommands", { commands: [
    { command: "start", description: "Открыть тренажёр" }, { command: "progress", description: "Мой прогресс" },
    { command: "lessons", description: "Мои занятия" }, { command: "help", description: "Помощь" } ] });
  api("setChatMenuButton", { menu_button: { type: "web_app", text: "Тренажёр", web_app: { url: app } } });
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === "dailyReminders").forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("dailyReminders").timeBased().everyDays(1).atHour(18).create();
}

/* ---------- Telegram ---------- */
function api(m, p) {
  const t = tok(); if (!t) return;
  return UrlFetchApp.fetch("https://api.telegram.org/bot" + t + "/" + m, { method: "post", contentType: "application/json", payload: JSON.stringify(p), muteHttpExceptions: true });
}
const appKb = () => ({ inline_keyboard: [[{ text: "📚 Открыть приложение", web_app: { url: appUrl_("") } }]] });
const send = (chat, text, kb) => tg_("sendMessage", { chat_id: chat, text: text, reply_markup: kb });   // tg_ (bot.gs): от главного бота, а если его не открывали — от старого

function handleUpdate(u) {
  const c = CacheService.getScriptCache();
  if (c.get("u" + u.update_id)) return;
  c.put("u" + u.update_id, "1", 600);
  const m = u.message; if (!m || !m.text) return;
  const chat = m.chat.id, cmd = m.text.trim().split(/[ @]/)[0].toLowerCase();
  if (cmd === "/start") send(chat, "Привет, " + (m.from.first_name || "друг") + "! 👋\nЭто тренажёр английского: порядок слов, новые слова, speaking.\nНажмите кнопку ниже или кнопку «Тренажёр» слева от поля ввода.", appKb());
  else if (cmd === "/help") send(chat, "/start — открыть тренажёр\n/progress — мой прогресс\n/lessons — мои занятия", appKb());
  else if (cmd === "/progress") send(chat, progressText(m.from.id), appKb());
  else if (cmd === "/lessons") send(chat, lessonsText(m.from.id));
}
function progressText(uid) {
  const r = SS.getSheetByName("Results").getDataRange().getValues().slice(1).filter(x => String(x[1]) === String(uid));
  const ok = r.reduce((a, x) => a + (Number(x[8]) || 0), 0);
  const w = SS.getSheetByName("Words").getDataRange().getValues().slice(1).filter(x => String(x[0]) === String(uid) && Number(x[3]) >= 3).length;
  return "📊 Ваш прогресс\nРешено упражнений: " + r.length + "\nВерно: " + ok + (r.length ? " (" + Math.round(ok / r.length * 100) + "%)" : "") + "\nВыучено слов: " + w;
}
function lessonsText(uid) {
  const a = attendance(uid);
  if (!a) return "Данные о ваших занятиях пока не внесены. Спросите учителя.";
  return "📅 Занятия\nОплачено: " + a.paid + "\nПосещено: " + a.attended + "\nОсталось: " + (a.paid - a.attended) + (a.next ? "\nСледующее: " + a.next : "");
}
function attendance(uid) {
  const r = SS.getSheetByName("Attendance").getDataRange().getValues().slice(1).find(x => String(x[0]) === String(uid));
  if (!r) return null;
  const n = r[4] instanceof Date ? Utilities.formatDate(r[4], Session.getScriptTimeZone(), "dd.MM HH:mm") : String(r[4] || "");
  return { paid: Number(r[2]) || 0, attended: Number(r[3]) || 0, next: n, note: String(r[5] || "") };
}

/* ---------- Напоминания: теперь в файле daily.gs (dailyStudents). Старый запуск на 18:00 ведёт туда же ---------- */
function dailyReminders() { return dailyStudents(); }
function broadcast(text) {
  SS.getSheetByName("Profiles").getDataRange().getValues().slice(1).forEach(r => { send(r[0], text, appKb()); Utilities.sleep(50); });
}
function broadcastPrompt() {
  const ui = SpreadsheetApp.getUi(), r = ui.prompt("Сообщение всем ученикам", "Введите текст:", ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() === ui.Button.OK && r.getResponseText().trim()) broadcast(r.getResponseText().trim());
}
function onOpen() { SpreadsheetApp.getUi().createMenu("Тренажёр").addItem("Написать всем ученикам", "broadcastPrompt").addToUi(); }

/* ---------- Проверка, что запрос идёт из Telegram ---------- */
function verify(init) {
  // Подпись проверяет checkTelegramSignature_ (students.gs): оба бота (BOT_TOKEN и APP_BOT_TOKEN), срок — сутки.
  // Раньше здесь была своя проверка, которая падала с ошибкой на любых данных входа, и слова/профиль не сохранялись.
  const t = tok(); if (!init || !t) return null;
  try {
    const f = checkTelegramSignature_(String(init), t);
    if (!f || !f.user || Date.now() / 1000 - Number(f.auth_date || 0) > 86400) return null;
    return JSON.parse(f.user);
  } catch (e) { return null; }
}

/* ---------- Приём данных ---------- */
function doPost(e) {
  const d = JSON.parse(e.postData.contents);
  if (d.action == "lead") return handleLead(d);      // заявки и запись на диагностику (файл leads)
  if (d.action == "verify") return handleVerify(d);  // вход студентов по номеру (файл students)
  if (typeof CABINET_ACTIONS != "undefined" && CABINET_ACTIONS.indexOf(d.action) >= 0) return handleCabinet(d);  // кабинет студента и учителя (файл cabinet)
  if (typeof LEAGUE_ACTIONS != "undefined" && LEAGUE_ACTIONS.indexOf(d.action) >= 0) return handleLeague(d);  // лига, награды, speaking club, опрос (файл league)
  if (d.update_id !== undefined) {   // бот: язык RU/UZ, кнопки записи (файл bot)
    if (!webhookOk_(e)) return HtmlService.createHtmlOutput("ok");   // подделка: пришло не от Telegram (нет секретного слова)
    return handleTelegramUpdate(d, String((e.parameter && e.parameter.b) || ""));   // b: main — @orientenglish_bot, old — старый бот
  }
  const u = verify(d.init); if (!u) return ContentService.createTextOutput("auth");   // без подписи Telegram ничего не пишем
  d.uid = String(u.id);
  if (typeof isMember_ == "function" && !isMember_(d.uid)) return ContentService.createTextOutput("not_student");   // только свои (students.gs)
  // Лимит: не больше 300 сохранений в час с одного аккаунта (защита от засорения таблицы)
  const rc = CacheService.getScriptCache(), rk = "rl_" + d.uid, rn = Number(rc.get(rk) || 0);
  if (rn >= 300) return ContentService.createTextOutput("limit");
  rc.put(rk, String(rn + 1), 3600);
  if (d.action !== "words" && d.action !== "profile") {   // ответ в упражнении: appendRow сам не даёт строкам наложиться, очередь не нужна
    SS.getSheetByName("Results").appendRow([new Date(), d.uid, cell_(d.name, 80), cell_(d.username, 60), cell_(d.sid, 20), cell_(d.tense, 30), cell_(d.type, 30), cell_(d.lvl, 10), Number(d.ok) ? 1 : 0, cell_(d.answer, 300)]);
    return ContentService.createTextOutput("ok");
  }
  let isNew = false;
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    if (d.action === "words") saveWords(d); else isNew = saveProfile(d);
    SpreadsheetApp.flush();   // записать в таблицу до того, как пустим следующего
  } finally { lock.releaseLock(); }
  if (isNew) tellNewProfile_(d);   // сообщение в Telegram — уже вне очереди
  return ContentService.createTextOutput("ok");
}
/** Возвращает true, если ученик новый. */
function saveProfile(d) {
  const sh = SS.getSheetByName("Profiles"), rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === String(d.uid)) { sh.getRange(i + 1, 1, 1, 6).setValues([[d.uid, cell_(d.name, 80), cell_(d.username, 60), cell_(d.lvl, 20), cell_(d.goal, 100), rows[i][5]]]); return false; }
  sh.appendRow([d.uid, cell_(d.name, 80), cell_(d.username, 60), cell_(d.lvl, 20), cell_(d.goal, 100), new Date()]);
  return true;
}
function tellNewProfile_(d) {
  const tid = PROP.getProperty("TEACHER_ID");
  if (tid && !(typeof isAdmin_ == "function" && isAdmin_(tid))) send(tid, "🆕 Новый ученик: " + String(d.name || "").slice(0, 80) + " (" + String(d.lvl || "").slice(0, 20) + (d.goal ? ", " + String(d.goal).slice(0, 100) : "") + ")");
}
/** Слова ученика. Пишем только его изменившиеся строки: раньше каждый раз переписывался весь лист со словами всех учеников,
 *  это надолго занимало очередь, а сбой посередине мог стереть чужие слова. */
function saveWords(d) {
  const sh = SS.getSheetByName("Words"), all = sh.getDataRange().getValues(), uid = String(d.uid);
  const list = Array.isArray(d.words) ? d.words.slice(0, WORDS_MAX) : [];   // не больше WORDS_MAX слов у одного ученика
  const mine = list.filter(x => x && x.w).map(x => [d.uid, cell_(x.w, 60), cell_(x.t, 120), Number(x.box) || 0, Number(x.c) || 0, Number(x.x) || 0, cell_(x.added, 40), /^\d{4}-\d\d-\d\d$/.test(x.due) ? "'" + x.due : ""]);   // due — день следующего повторения
  if (all[0][7] !== "Повторить") sh.getRange(1, 8).setValue("Повторить");

  // Свои строки, а если их не хватает — пустые (остались от удалённых слов), потом новые внизу
  const own = [], empty = [];
  for (let i = 1; i < all.length; i++) { const id = String(all[i][0]); if (id === uid) own.push(i + 1); else if (!id) empty.push(i + 1); }
  const place = own.slice(0, mine.length).concat(empty.slice(0, Math.max(0, mine.length - own.length)));
  for (let n = all.length + 1; place.length < mine.length; n++) place.push(n);
  place.sort((a, b) => a - b);

  const txt = v => v instanceof Date ? Utilities.formatDate(v, "Asia/Tashkent", "yyyy-MM-dd") : String(v == null ? "" : v).replace(/^'/, "");
  const same = (row, v) => row <= all.length && v.every((x, k) => txt(x) === txt(all[row - 1][k]));
  const todo = mine.map((v, k) => ({ row: place[k], v: v })).filter(x => !same(x.row, x.v));
  own.slice(mine.length).forEach(row => todo.push({ row: row, v: ["", "", "", "", "", "", "", ""] }));   // слов стало меньше
  todo.sort((a, b) => a.row - b.row);
  const last = todo.length ? todo[todo.length - 1].row : 0;
  if (last > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), last - sh.getMaxRows());
  for (let i = 0; i < todo.length;) {   // соседние строки пишем одним куском
    let j = i + 1; while (j < todo.length && todo[j].row === todo[j - 1].row + 1) j++;
    sh.getRange(todo[i].row, 1, j - i, 8).setValues(todo.slice(i, j).map(x => x.v));
    i = j;
  }
}
function doGet(e) {
  const p = e.parameter || {}; let uid = String(p.uid || ""), out = {};
  if (p.action === "news") return newsResponse(); // новости из Telegram-канала (файл news.gs), без входа
  if (p.action === "content") return contentResponse_(); // упражнения Word Order (листы Tenses и Sentences), без входа
  const u = verify(p.init); if (!u) return ContentService.createTextOutput(JSON.stringify({ error: "auth" })).setMimeType(ContentService.MimeType.JSON);
  if (typeof isMember_ == "function" && !isMember_(u.id)) return ContentService.createTextOutput(JSON.stringify({ error: "not_student" })).setMimeType(ContentService.MimeType.JSON);
  uid = String(u.id);   // только свои данные: ID берётся из подписи Telegram, а не из адреса
  if (p.action === "words" && uid) out.words = SS.getSheetByName("Words").getDataRange().getValues().slice(1).filter(r => String(r[0]) === uid).map(r => ({ w: r[1], t: r[2], box: r[3], c: r[4], x: r[5], added: r[6], due: r[7] instanceof Date ? Utilities.formatDate(r[7], "Asia/Tashkent", "yyyy-MM-dd") : String(r[7] || "").replace(/^'/, "") }));
  if (p.action === "profile" && uid) { const r = SS.getSheetByName("Profiles").getDataRange().getValues().slice(1).find(x => String(x[0]) === uid); if (r) out.profile = { name: r[1], lvl: r[3], goal: r[4] }; }
  if (p.action === "attendance" && uid) { const a = attendance(uid); if (a) out.att = a; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- Упражнения Word Order для приложения ----------
 * Раньше приложение читало листы Tenses и Sentences прямо из таблицы, и поэтому таблицу
 * приходилось открывать «всем, у кого есть ссылка» (а в ней телефоны). Теперь листы отдаёт скрипт,
 * а таблицу можно закрыть. Отдаются ТОЛЬКО эти два листа. Обновление — в течение 10 минут. */
const WORDS_MAX = 3000;   // максимум слов в словаре одного ученика
function contentResponse_() {
  const c = CacheService.getScriptCache(), hit = c.get("content");
  if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);
  const rows = n => { const sh = SS.getSheetByName(n); return sh && sh.getLastRow() > 0 ? sh.getDataRange().getDisplayValues() : []; };
  const txt = JSON.stringify({ tenses: rows("Tenses"), sentences: rows("Sentences") });
  try { if (txt.length < 95000) c.put("content", txt, 600); } catch (err) {}
  return ContentService.createTextOutput(txt).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- Сообщения боту: проверка, что их прислал Telegram ----------
 * setupBotLang (bot.gs) придумывает секретное слово WEBHOOK_SECRET и регистрирует у Telegram адрес
 * вида …/exec?s=СЕКРЕТ. Сообщение без правильного слова — подделка, его игнорируем.
 * Если свойства WEBHOOK_SECRET нет, бот не отвечает: запустите setupBotLang. */
function webhookOk_(e) {
  const secret = PROP.getProperty("WEBHOOK_SECRET");
  if (!secret) return false;   // секрета нет — значит, бот не настроен: ничего не принимаем (запустите setupBotLang)
  return String((e && e.parameter && e.parameter.s) || "") === secret;
}
