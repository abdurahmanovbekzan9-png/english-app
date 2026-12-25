/**
 * Бот Orient English Express: приветствие, меню, язык RU/UZ, база подписчиков.
 * Работает в том же проекте Google Apps Script, что и leads.gs и students.gs.
 *
 * КАК ПОДКЛЮЧИТЬ / ОБНОВИТЬ:
 * 1. В проекте Apps Script откройте файл bot → удалите весь старый код → вставьте весь этот код.
 * 2. В функции doPost(e) (файл «Код») сообщения Telegram должны идти сюда:
 *      if (d.update_id !== undefined) return handleTelegramUpdate(d);
 * 3. «Свойства скрипта»: BOT_TOKEN и APP_BOT_TOKEN — токены двух ботов (уже есть, порядок не важен).
 *    Главный бот — @orientenglish_bot (MAIN_BOT_USERNAME ниже): он отвечает ученикам и шлёт напоминания.
 *    Второй, старый бот отвечает «мы переехали» и даёт кнопку в главный. Кто из них кто, setupBotLang узнаёт сам.
 *    Необязательно: APP_URL — адрес Mini App, если он не такой, как ниже в DEFAULT_APP_URL.
 * 4. Новое развёртывание (Управление развёртываниями → карандаш → Версия: «Новая версия» → «Развернуть»).
 * 5. Вверху редактора выберите функцию setupBotLang → «Выполнить» (один раз после обновления).
 *    Она подключит бота, поставит меню команд на русском и узбекском и включит напоминания о диагностике.
 *
 * ЯЗЫК: при первом /start язык берётся из настроек Telegram (узбекский → узбекский, иначе русский).
 * Под приветствием есть кнопка «🇺🇿 Oʻzbekcha» / «🇷🇺 Русский», ещё команда /lang.
 * Выбор сохраняется на листе «Подписчики» и используется в напоминаниях и в приложении.
 *
 * ЛИСТ «Подписчики» (создастся сам): все, кто нажал /start. Колонка «Источник» заполняется,
 * если человек пришёл по ссылке с меткой, например https://t.me/ВАШ_БОТ?start=insta → «insta».
 */

var DEFAULT_APP_URL = "https://abdurahmanovbekzan9-png.github.io/english-app/";
// Рабочий адрес скрипта (тот же, что API_URL в index.html). Его получает Telegram.
// Нельзя брать ScriptApp.getService().getUrl(): из редактора он отдаёт тестовый адрес /dev, и Telegram получает отказ 401.
// Если адрес развертывания когда-нибудь изменится — впишите новый в «Свойства скрипта» → EXEC_URL.
var DEFAULT_EXEC_URL = "https://script.google.com/macros/s/AKfycbyzSfQkHh78EeNQYFWISRYqnAVc3moQL1ZwyQQPWGIuBoOI8rDGPsTRwjGynekOxTFO/exec";
var WELCOME_IMG = "https://raw.githubusercontent.com/abdurahmanovbekzan9-png/english-app/main/bot/welcome.png";
var SITE_URL = "https://orientenglish.com/";
var PHONE = "+998 78 555 08 07";
var SUBS_SHEET = "Подписчики";
var MAIN_BOT_USERNAME = "orientenglish_bot";   // главный бот

// ===== Все тексты бота на двух языках (меняйте здесь) =====
var TXT = {
  ru: {
    hello: "Привет",
    welcome: "Это <b>Orient English Express</b>: английский за 30 дней.\n\n" +
             "📚 <b>Учитесь у нас?</b> Откройте приложение: книги, слова и упражнения.\n" +
             "📞 <b>Новенький?</b> Запишитесь на бесплатную диагностику с завучем.",
    btnApp: "📚 Открыть приложение",
    btnDiag: "📞 Бесплатная диагностика",
    btnContact: "💬 Связаться с нами",
    btnSite: "🌐 Сайт",
    btnOtherLang: "🇺🇿 Oʻzbek tiliga oʻtish",
    menuBtn: "Открыть",
    contact: "<b>Мы на связи</b> 💬\n\n📞 {phone}\n🌐 {site}\n\nИли оставьте заявку, и завуч сам вам позвонит:",
    btnLead: "📞 Оставить заявку",
    appMsg: "📚 Ваше приложение:",
    btnAppShort: "Открыть приложение",
    diagMsg: "📞 Бесплатная диагностика с завучем: 2 минуты, чтобы записаться.",
    btnBook: "Записаться",
    btnTest: "🎯 Узнать свой уровень",
    moved: "Мы переехали 🚆\nТеперь книги, упражнения, напоминания и запись на диагностику в новом боте: @{bot}",
    btnMoved: "Перейти в новый бот",
    chooseLang: "Выберите язык / Tilni tanlang:",
    langSaved: "Готово! Теперь бот и приложение на русском.",
    // Для тех, кто у нас ещё не учится (приложение закрыто, см. MEMBERS_ONLY в students.gs)
    welcomeNew: "Это <b>Orient English Express</b>: английский за 30 дней.\n\n" +
                "📞 Запишитесь на <b>бесплатную диагностику</b> с завучем или позвоните нам прямо сейчас.\n\n" +
                "🎓 <b>Уже учитесь у нас?</b> Нажмите «Я студент — войти» и подтвердите номер.",
    btnCall: "☎️ Позвонить сейчас",
    btnIamStudent: "🎓 Я студент — войти",
    callMsg: "☎️ Нажмите на номер, чтобы позвонить:\n<b>{phone}</b>",
    askPhone: "Нажмите кнопку внизу <b>«📱 Отправить мой номер»</b>.\nМы сверим его со списком студентов Orient English Express.",
    btnSharePhone: "📱 Отправить мой номер",
    loginOk: "✅ Готово{name}! Доступ открыт: книги, слова и упражнения ждут вас.",
    loginNo: "Номер <b>{num}</b> не найден в списке студентов.\nЕсли вы учитесь у нас, позвоните: {phone}. Мы проверим и откроем доступ.",
    loginForeign: "Отправьте, пожалуйста, свой номер кнопкой внизу, а не чужой контакт.",
    onlyStudents: "🔒 Это доступно только студентам Orient English Express.\nЕсли вы учитесь у нас, нажмите «Я студент — войти».",
    // Запись на диагностику
    bookedTitle: "✅ <b>Вы записаны на бесплатную диагностику</b>",
    quickTitle: "✅ <b>Заявка принята!</b>\nОператор Orient English Express позвонит вам в ближайшее рабочее время и подберёт удобное время диагностики.\n\n📞 {phone}",
    when: "🗓 {when}",
    fmt: "🏫 Формат: {fmt}",
    duration: "⏱ 30 минут, с завучем один на один",
    online: "💻 Ссылку на встречу пришлёт администратор",
    address: "📍 {address}",
    bookedText: "Оператор позвонит, чтобы подтвердить запись. Мы напомним за день и за 2 часа.\nЕсли планы изменятся, нажмите «Перенести».",
    remind24: "⏰ <b>Напоминаем о бесплатной диагностике</b>",
    remind2: "⏰ <b>Скоро ваша диагностика: сегодня в {time}</b>",
    remindAsk: "Вы придёте?",
    btnOk: "✅ Приду",
    btnMove: "🔁 Перенести",
    okReply: "Отлично, ждём вас! 🙌\nЕсли что-то изменится, позвоните: {phone}",
    moveReply: "Хорошо, это время освободили. Выберите новое удобное время 👇",
    btnNewTime: "🗓 Выбрать новое время",
    gone: "Эта запись уже отменена или не найдена.",
    past: "Время этой записи уже прошло.",
    fmtOffline: "Офлайн", fmtOnline: "Онлайн",
    wd: ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"],
    at: " в "
  },
  uz: {
    hello: "Salom",
    welcome: "Bu <b>Orient English Express</b>: 30 kunda ingliz tili.\n\n" +
             "📚 <b>Bizda oʻqiysizmi?</b> Ilovani oching: kitoblar, soʻzlar va mashqlar.\n" +
             "📞 <b>Yangi keldingizmi?</b> Oʻquv boʻlimi rahbari bilan bepul diagnostikaga yoziling.",
    btnApp: "📚 Ilovani ochish",
    btnDiag: "📞 Bepul diagnostika",
    btnContact: "💬 Biz bilan bogʻlanish",
    btnSite: "🌐 Sayt",
    btnOtherLang: "🇷🇺 Перейти на русский",
    menuBtn: "Ochish",
    contact: "<b>Biz aloqadamiz</b> 💬\n\n📞 {phone}\n🌐 {site}\n\nYoki ariza qoldiring, oʻquv boʻlimi rahbari oʻzi qoʻngʻiroq qiladi:",
    btnLead: "📞 Ariza qoldirish",
    appMsg: "📚 Sizning ilovangiz:",
    btnAppShort: "Ilovani ochish",
    diagMsg: "📞 Oʻquv boʻlimi rahbari bilan bepul diagnostika: yozilish 2 daqiqa oladi.",
    btnBook: "Yozilish",
    btnTest: "🎯 Darajangizni bilib oling",
    moved: "Biz koʻchdik 🚆\nEndi kitoblar, mashqlar, eslatmalar va diagnostikaga yozilish yangi botda: @{bot}",
    btnMoved: "Yangi botga oʻtish",
    chooseLang: "Выберите язык / Tilni tanlang:",
    langSaved: "Tayyor! Endi bot va ilova oʻzbek tilida.",
    welcomeNew: "Bu <b>Orient English Express</b>: 30 kunda ingliz tili.\n\n" +
                "📞 Oʻquv boʻlimi rahbari bilan <b>bepul diagnostikaga</b> yoziling yoki hoziroq qoʻngʻiroq qiling.\n\n" +
                "🎓 <b>Bizda oʻqiysizmi?</b> «Men oʻquvchiman — kirish» tugmasini bosib, raqamingizni tasdiqlang.",
    btnCall: "☎️ Hoziroq qoʻngʻiroq qilish",
    btnIamStudent: "🎓 Men oʻquvchiman — kirish",
    callMsg: "☎️ Qoʻngʻiroq qilish uchun raqamni bosing:\n<b>{phone}</b>",
    askPhone: "Pastdagi <b>«📱 Raqamimni yuborish»</b> tugmasini bosing.\nUni Orient English Express oʻquvchilari roʻyxati bilan solishtiramiz.",
    btnSharePhone: "📱 Raqamimni yuborish",
    loginOk: "✅ Tayyor{name}! Kirish ochildi: kitoblar, soʻzlar va mashqlar sizni kutmoqda.",
    loginNo: "<b>{num}</b> raqami oʻquvchilar roʻyxatida topilmadi.\nAgar bizda oʻqisangiz, qoʻngʻiroq qiling: {phone}. Tekshirib, kirishni ochamiz.",
    loginForeign: "Iltimos, pastdagi tugma orqali oʻz raqamingizni yuboring, boshqa kontaktni emas.",
    onlyStudents: "🔒 Bu faqat Orient English Express oʻquvchilari uchun.\nAgar bizda oʻqisangiz, «Men oʻquvchiman — kirish» tugmasini bosing.",
    bookedTitle: "✅ <b>Siz bepul diagnostikaga yozildingiz</b>",
    quickTitle: "✅ <b>Ariza qabul qilindi!</b>\nOrient English Express operatori yaqin ish vaqtida qoʻngʻiroq qilib, diagnostika uchun qulay vaqtni tanlaydi.\n\n📞 {phone}",
    when: "🗓 {when}",
    fmt: "🏫 Format: {fmt}",
    duration: "⏱ 30 daqiqa, oʻquv boʻlimi rahbari bilan yakkama-yakka",
    online: "💻 Uchrashuv havolasini administrator yuboradi",
    address: "📍 {address}",
    bookedText: "Yozuvni tasdiqlash uchun operator qoʻngʻiroq qiladi. Bir kun va 2 soat oldin eslatamiz.\nRejangiz oʻzgarsa, «Koʻchirish» tugmasini bosing.",
    remind24: "⏰ <b>Bepul diagnostika haqida eslatma</b>",
    remind2: "⏰ <b>Diagnostikangiz yaqinlashdi: bugun soat {time} da</b>",
    remindAsk: "Kelasizmi?",
    btnOk: "✅ Kelaman",
    btnMove: "🔁 Koʻchirish",
    okReply: "Ajoyib, sizni kutamiz! 🙌\nBiror narsa oʻzgarsa, qoʻngʻiroq qiling: {phone}",
    moveReply: "Yaxshi, bu vaqt boʻshatildi. Yangi qulay vaqtni tanlang 👇",
    btnNewTime: "🗓 Yangi vaqtni tanlash",
    gone: "Bu yozuv allaqachon bekor qilingan yoki topilmadi.",
    past: "Bu yozuv vaqti allaqachon oʻtib ketgan.",
    fmtOffline: "Oflayn", fmtOnline: "Onlayn",
    wd: ["yakshanba", "dushanba", "seshanba", "chorshanba", "payshanba", "juma", "shanba"],
    at: ", soat "
  }
};

/** Текст на нужном языке; {phone}, {when} и т.п. подставляются из vars. */
function tx_(lang, key, vars) {
  var s = (TXT[lang] && TXT[lang][key] != null) ? TXT[lang][key] : TXT.ru[key];
  if (typeof s != "string") return s;
  vars = vars || {};
  vars.phone = vars.phone || PHONE;
  vars.site = vars.site || SITE_URL;
  return s.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] != null ? vars[k] : m; });
}

function appUrl_(lang) {
  var u = PropertiesService.getScriptProperties().getProperty("APP_URL") || DEFAULT_APP_URL;
  return lang ? u + (u.indexOf("?") < 0 ? "?" : "&") + "lang=" + lang : u;
}

function leadUrl_(lang) {
  var u = appUrl_(lang);
  return u + (u.indexOf("?") < 0 ? "?" : "&") + "lead=1";
}

/** Адрес приложения сразу с тестом уровня (для новых людей). */
function testUrl_(lang) {
  var u = appUrl_(lang);
  return u + (u.indexOf("?") < 0 ? "?" : "&") + "test=1";
}

// ===== Два бота: главный и старый =====
var BOT_NOW = "";   // какой бот прислал текущее сообщение: "main" или "old"; пусто — отправляем сами (напоминания, заявки)

/** Токены: { main, old }. Какой из двух главный, записывает setupBotLang в свойство MAIN_BOT. */
function botKeys_() {
  var p = PropertiesService.getScriptProperties(), m = p.getProperty("MAIN_BOT");
  if (m != "BOT_TOKEN" && m != "APP_BOT_TOKEN") m = p.getProperty("APP_BOT_TOKEN") ? "APP_BOT_TOKEN" : "BOT_TOKEN";
  var main = p.getProperty(m) || "", old = p.getProperty(m == "BOT_TOKEN" ? "APP_BOT_TOKEN" : "BOT_TOKEN") || "";
  return { main: main, old: old == main ? "" : old, ready: !!p.getProperty("MAIN_BOT") };
}
/** Бот не может написать человеку, потому что тот его ни разу не открывал. */
function noChat_(r) { return /chat not found|can't initiate|PEER_ID_INVALID/i.test(String(r && r.description)); }

/** Запрос к Telegram. Отвечаем от того бота, которому написали. Сами пишем от главного,
 *  а если человек открывал только старого — от старого. */
function tg_(method, payload, which) {
  var k = botKeys_(), w = which || BOT_NOW || "main", r = tgRaw_(w == "old" && k.old ? k.old : k.main, method, payload);
  if (!r.ok && !which && !BOT_NOW && k.old && payload && Number(payload.chat_id) > 0 && noChat_(r)) r = tgRaw_(k.old, method, payload);
  return r;
}
function tgRaw_(token, method, payload) {
  var res = UrlFetchApp.fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "post", contentType: "application/json",
    payload: JSON.stringify(payload || {}), muteHttpExceptions: true
  });
  try { return JSON.parse(res.getContentText()); } catch (e) { return { ok: false, description: res.getContentText().slice(0, 200) }; }
}

// ===== Подписчики и язык =====

function detectLang_(from) { return /^uz/i.test((from && from.language_code) || "") ? "uz" : "ru"; }

function subsSheet_() {
  var ss = book_();   // book_() — из leads.gs
  var sh = ss.getSheetByName(SUBS_SHEET);
  if (!sh) {
    sh = ss.insertSheet(SUBS_SHEET);
    sh.appendRow(["Telegram ID", "Имя", "Username", "Язык", "Источник", "Первый вход", "Последний вход"]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function subsRow_(sh, uid) {
  var n = sh.getLastRow() - 1;
  if (n < 1) return -1;
  var ids = sh.getRange(2, 1, n, 1).getValues();
  for (var i = 0; i < n; i++) if (String(ids[i][0]) == String(uid)) return i + 2;
  return -1;
}

/** Сохранённый язык человека ("ru" / "uz") или "" если ещё не выбирал. */
function botLang_(uid) {
  uid = String(uid || "");
  if (!uid) return "";
  var cache = CacheService.getScriptCache(), v = cache.get("lang_" + uid);
  if (v) return v == "-" ? "" : v;
  var lang = "";
  try {
    var sh = book_().getSheetByName(SUBS_SHEET);
    if (sh) { var r = subsRow_(sh, uid); if (r > 0) lang = String(sh.getRange(r, 4).getValue()); }
  } catch (e) { console.error("botLang: " + e); }
  if (lang != "ru" && lang != "uz") lang = "";
  cache.put("lang_" + uid, lang || "-", 21600);
  return lang;
}

/** Добавляет человека в «Подписчики» или обновляет его строку. lang и source — необязательные. */
function saveSub_(from, lang, source) {
  if (!from || !from.id) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    var sh = subsSheet_(), uid = String(from.id), r = subsRow_(sh, uid), now = new Date();
    var name = ((from.first_name || "") + " " + (from.last_name || "")).trim().slice(0, 100);
    var un = from.username ? "@" + from.username : "";
    if (r < 0) {
      sh.appendRow([uid, cell_(name), cell_(un), lang || "", source || "", now, now]);
    } else {
      var cur = sh.getRange(r, 1, 1, 7).getValues()[0];
      sh.getRange(r, 2, 1, 6).setValues([[name ? cell_(name) : cur[1], un ? cell_(un) : cur[2], lang || cur[3], cur[4] || source || "", cur[5] || now, now]]);
    }
  } finally {
    lock.releaseLock();
  }
  if (lang) CacheService.getScriptCache().put("lang_" + String(from.id), lang, 21600);
}

// ===== Сообщения =====

function mainKeyboard_(lang, member) {
  var other = lang == "uz" ? "ru" : "uz";
  // Чужим (ещё не учатся у нас): только запись на диагностику, звонок и вход для студентов
  if (!member) return { inline_keyboard: [
    [{ text: tx_(lang, "btnDiag"), web_app: { url: leadUrl_(lang) } }],
    [{ text: tx_(lang, "btnTest"), web_app: { url: testUrl_(lang) } }],
    [{ text: tx_(lang, "btnCall"), callback_data: "call" }],
    [{ text: tx_(lang, "btnIamStudent"), callback_data: "login" }],
    [{ text: tx_(lang, "btnOtherLang"), callback_data: "lang:" + other }]
  ]};
  return { inline_keyboard: [
    [{ text: tx_(lang, "btnApp"), web_app: { url: appUrl_(lang) } }],
    [{ text: tx_(lang, "btnDiag"), web_app: { url: leadUrl_(lang) } }],
    [{ text: tx_(lang, "btnContact"), callback_data: "contact" }, { text: tx_(lang, "btnSite"), url: SITE_URL }],
    [{ text: tx_(lang, "btnOtherLang"), callback_data: "lang:" + other }]
  ]};
}

function sendWelcome_(chatId, firstName, lang, uid) {
  var member = memberSafe_(uid || chatId);
  var caption = "<b>" + tx_(lang, "hello") + (firstName ? ", " + escapeHtml_(firstName) : "") + "! 👋</b>\n" + tx_(lang, member ? "welcome" : "welcomeNew");
  var r = tg_("sendPhoto", { chat_id: chatId, photo: WELCOME_IMG, caption: caption, parse_mode: "HTML", reply_markup: mainKeyboard_(lang, member) });
  if (!r.ok) tg_("sendMessage", { chat_id: chatId, text: caption, parse_mode: "HTML", reply_markup: mainKeyboard_(lang, member) });
}

/** Свой ли человек (students.gs → isMember_). Если файла students нет — пускаем всех, как раньше. */
function memberSafe_(uid) { return typeof isMember_ == "function" ? isMember_(uid) : true; }

/** «Позвонить сейчас»: номер текстом (в Telegram он нажимается) и карточка контакта с кнопкой звонка. */
function sendCall_(chatId, lang) {
  tg_("sendMessage", { chat_id: chatId, parse_mode: "HTML", text: tx_(lang, "callMsg") });
  tg_("sendContact", { chat_id: chatId, phone_number: PHONE.replace(/[^\d+]/g, ""), first_name: "Orient English Express" });
}

/** «Я студент — войти»: кнопка внизу, которая отправляет боту номер человека. */
function askPhone_(chatId, lang) {
  tg_("sendMessage", { chat_id: chatId, parse_mode: "HTML", text: tx_(lang, "askPhone"),
    reply_markup: { keyboard: [[{ text: tx_(lang, "btnSharePhone"), request_contact: true }]], resize_keyboard: true, one_time_keyboard: true } });
}

/** Человек прислал номер кнопкой. Принимаем только его собственный номер (user_id совпадает). */
function loginContact_(m, lang) {
  var chat = m.chat.id, from = m.from || {}, c = m.contact || {};
  if (!c.user_id || String(c.user_id) != String(from.id)) {
    tg_("sendMessage", { chat_id: chat, text: tx_(lang, "loginForeign") });
    return;
  }
  var phone = normPhone_(c.phone_number);   // normPhone_, loginByPhone_ — students.gs
  var who = typeof loginByPhone_ == "function" ? loginByPhone_(phone, from.id, from) : null;
  if (!who) {
    tg_("sendMessage", { chat_id: chat, parse_mode: "HTML", text: tx_(lang, "loginNo", { num: "+" + phone }),
      reply_markup: { remove_keyboard: true } });
    sendWelcome_(chat, from.first_name, lang, from.id);
    return;
  }
  var nm = who.name ? ", " + escapeHtml_(String(who.name).split(" ")[0]) : "";
  tg_("sendMessage", { chat_id: chat, parse_mode: "HTML", text: tx_(lang, "loginOk", { name: nm }), reply_markup: { remove_keyboard: true } });
  sendWelcome_(chat, from.first_name, lang, from.id);
}

/** Команды только для своих: чужим — объяснение и кнопка входа. */
function onlyStudents_(chatId, lang) {
  tg_("sendMessage", { chat_id: chatId, text: tx_(lang, "onlyStudents"),
    reply_markup: { inline_keyboard: [[{ text: tx_(lang, "btnIamStudent"), callback_data: "login" }], [{ text: tx_(lang, "btnDiag"), web_app: { url: leadUrl_(lang) } }]] } });
}

function sendContact_(chatId, lang) {
  tg_("sendMessage", {
    chat_id: chatId, parse_mode: "HTML", text: tx_(lang, "contact"),
    reply_markup: { inline_keyboard: [[{ text: tx_(lang, "btnLead"), web_app: { url: leadUrl_(lang) } }]] }
  });
}

function sendLangChoice_(chatId) {
  tg_("sendMessage", {
    chat_id: chatId, text: tx_("ru", "chooseLang"),
    reply_markup: { inline_keyboard: [[{ text: "🇷🇺 Русский", callback_data: "lang:ru" }, { text: "🇺🇿 Oʻzbekcha", callback_data: "lang:uz" }]] }
  });
}

/** Кнопка «Открыть» слева от поля ввода — на языке этого человека. */
function setChatMenu_(chatId, lang) {
  tg_("setChatMenuButton", { chat_id: chatId, menu_button: { type: "web_app", text: tx_(lang, "menuBtn"), web_app: { url: appUrl_(lang) } } });
}

/** Старый бот: «мы переехали» и кнопка в главный. Метка из ссылки (?start=insta) сохраняется. */
function sendMoved_(chatId, lang, source) {
  tg_("sendMessage", { chat_id: chatId, text: tx_(lang, "moved", { bot: MAIN_BOT_USERNAME }),
    reply_markup: { inline_keyboard: [[{ text: tx_(lang, "btnMoved"), url: "https://t.me/" + MAIN_BOT_USERNAME + "?start=" + (source || "moved") }]] } });
}

/** bot — метка b из адреса webhook («main» или «old»), её ставит setupBotLang и передаёт doPost (файл «Код»). */
/** Ответ для Telegram. Именно HtmlService: ContentService отвечает перенаправлением (302), Telegram считает это ошибкой
 *  и присылает то же сообщение снова и снова. */
function botOk_() { return HtmlService.createHtmlOutput("ok"); }

function handleTelegramUpdate(update, bot) {
  try {
    var keys = botKeys_();
    BOT_NOW = bot == "main" || !keys.old ? "main" : "old";   // без метки — прежний адрес, то есть старый бот
    // Telegram иногда присылает одно и то же сообщение повторно — обрабатываем один раз
    var dc = CacheService.getScriptCache(), uk = "u" + BOT_NOW + update.update_id;   // у каждого бота своя нумерация
    if (dc.get(uk)) return botOk_();
    dc.put(uk, "1", 21600);
    if (BOT_NOW == "old" && keys.ready) {
      var om = update.message, oq = update.callback_query, keep = oq && /^(dg|rem|rn):/.test(String(oq.data));   // кнопки под уже отправленными сообщениями работают
      if (!keep) {
        var of = (om || oq || {}).from || {}, oc = om ? om.chat : oq && oq.message && oq.message.chat;
        if (oq) tg_("answerCallbackQuery", { callback_query_id: oq.id });
        if (oc && oc.type == "private") sendMoved_(oc.id, botLang_(of.id) || detectLang_(of), /^\/start\s/.test(String(om && om.text)) ? String(om.text).split(/\s+/)[1].replace(/[^\w\-]/g, "").slice(0, 40) : "");
        return botOk_();
      }
    }
    var m = update.message;
    if (m && m.chat && m.chat.type == "private") {
      var from = m.from || {}, chat = m.chat.id;
      var saved = botLang_(from.id), lang = saved || detectLang_(from);
      var text = String(m.text || "").split("@")[0].trim();
      var cmd = text.split(/\s+/)[0];
      var guarded = ["/app", "/progress", "/lessons"].indexOf(cmd) >= 0;
      if (m.contact) loginContact_(m, lang);
      else if (guarded && !memberSafe_(from.id)) onlyStudents_(chat, lang);
      else if (cmd == "/start") {
        var source = String(text.split(/\s+/)[1] || "").replace(/[^\w\-]/g, "").slice(0, 40);
        saveSub_(from, lang, source);
        if (!saved) setChatMenu_(chat, lang);
        sendWelcome_(chat, from.first_name, lang);
      }
      else if (cmd == "/menu") sendWelcome_(chat, from.first_name, lang);
      else if (cmd == "/lang") sendLangChoice_(chat);
      else if (cmd == "/app") tg_("sendMessage", { chat_id: chat, text: tx_(lang, "appMsg"), reply_markup: { inline_keyboard: [[{ text: tx_(lang, "btnAppShort"), web_app: { url: appUrl_(lang) } }]] } });
      else if (cmd == "/diagnostika") tg_("sendMessage", { chat_id: chat, text: tx_(lang, "diagMsg"), reply_markup: { inline_keyboard: [[{ text: tx_(lang, "btnBook"), web_app: { url: leadUrl_(lang) } }]] } });
      else if (cmd == "/contact") sendContact_(chat, lang);
      // Команды тренажёра из файла «Код» (прогресс и занятия) — работают как раньше
      else if (cmd == "/progress" && typeof progressText == "function") tg_("sendMessage", { chat_id: chat, text: progressText(from.id) });
      else if (cmd == "/lessons" && typeof lessonsText == "function") tg_("sendMessage", { chat_id: chat, text: lessonsText(from.id) });
      else if (cmd == "/help") sendWelcome_(chat, from.first_name, lang);
      else {
        if (!saved) saveSub_(from, lang, "");
        sendWelcome_(chat, from.first_name, lang);
      }
    }
    var cq = update.callback_query;
    if (cq) {
      var data = String(cq.data || "");
      var chatId = cq.message && cq.message.chat && cq.message.chat.id;
      if (data.indexOf("dg:") == 0) {
        handleDiagCallback_(cq);              // кнопки «Приду» / «Перенести» — в leads.gs
      } else if (/^(rem|rn):/.test(data) && typeof handleDailyCallback_ == "function") {
        handleDailyCallback_(cq);             // «Не напоминать», «Хочу продолжить» — в daily.gs
      } else if (data.indexOf("lang:") == 0) {
        var nl = data.slice(5) == "uz" ? "uz" : "ru";
        tg_("answerCallbackQuery", { callback_query_id: cq.id, text: tx_(nl, "langSaved") });
        saveSub_(cq.from, nl, "");
        if (chatId) { setChatMenu_(chatId, nl); sendWelcome_(chatId, cq.from && cq.from.first_name, nl); }
      } else {
        tg_("answerCallbackQuery", { callback_query_id: cq.id });
        var cl = botLang_(cq.from && cq.from.id) || detectLang_(cq.from);
        if (data == "contact" && chatId) sendContact_(chatId, cl);
        else if (data == "call" && chatId) sendCall_(chatId, cl);
        else if (data == "login" && chatId) askPhone_(chatId, cl);
      }
    }
  } catch (err) {
    console.error("bot: " + err + (err && err.stack ? "\n" + err.stack : ""));
    if (typeof noteError_ == "function") noteError_("бот", err);
  }
  return botOk_();
}

/** Запустите вручную после каждого обновления этого файла. */
function setupBotLang() {
  // Секретное слово для адреса бота: без него сообщения считаются подделкой (проверка — webhookOk_ в «Код»)
  var props = PropertiesService.getScriptProperties(), secret = props.getProperty("WEBHOOK_SECRET");
  if (!secret) { secret = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, ""); props.setProperty("WEBHOOK_SECRET", secret); }
  // Какой токен от какого бота: спрашиваем у Telegram
  var found = {}, seen = [];
  ["BOT_TOKEN", "APP_BOT_TOKEN"].forEach(function (key) {
    var t = props.getProperty(key); if (!t) return;
    var me = tgRaw_(t, "getMe", {}), un = me.ok ? String(me.result.username) : "";
    seen.push(key + " → " + (un ? "@" + un : "токен не работает")); if (un.toLowerCase() == MAIN_BOT_USERNAME) found.main = key;
  });
  console.log("Токены: " + (seen.join(", ") || "не заданы"));
  if (!found.main) {
    console.log("❗ Нет токена @" + MAIN_BOT_USERNAME + ". Откройте «Настройки проекта» → «Свойства скрипта», вставьте его токен из @BotFather в APP_BOT_TOKEN и запустите setupBotLang ещё раз. Пока ничего не изменено.");
    return;
  }
  props.setProperty("MAIN_BOT", found.main);
  var hook = (props.getProperty("EXEC_URL") || DEFAULT_EXEC_URL) + "?s=" + secret;
  var log = [];
  BOT_NOW = "main";
  log.push(["setWebhook @" + MAIN_BOT_USERNAME, tg_("setWebhook", { url: hook + "&b=main", allowed_updates: ["message", "callback_query"], drop_pending_updates: true })]);
  log.push(["setMyCommands ru", tg_("setMyCommands", { commands: [
    { command: "start", description: "Главное меню" },
    { command: "app", description: "Открыть приложение" },
    { command: "diagnostika", description: "Бесплатная диагностика" },
    { command: "contact", description: "Связаться с нами" },
    { command: "progress", description: "Мой прогресс" },
    { command: "lessons", description: "Мои занятия" },
    { command: "lang", description: "Язык / Til" }
  ]})]);
  log.push(["setMyCommands uz", tg_("setMyCommands", { language_code: "uz", commands: [
    { command: "start", description: "Bosh menyu" },
    { command: "app", description: "Ilovani ochish" },
    { command: "diagnostika", description: "Bepul diagnostika" },
    { command: "contact", description: "Biz bilan bogʻlanish" },
    { command: "progress", description: "Mening natijam" },
    { command: "lessons", description: "Mening darslarim" },
    { command: "lang", description: "Til / Язык" }
  ]})]);
  log.push(["setChatMenuButton", tg_("setChatMenuButton", { menu_button: { type: "web_app", text: "Открыть", web_app: { url: appUrl_("") } } })]);
  log.push(["setMyShortDescription ru", tg_("setMyShortDescription", { short_description: "Английский за 30 дней. Приложение для учеников и бесплатная диагностика с завучем." })]);
  log.push(["setMyShortDescription uz", tg_("setMyShortDescription", { language_code: "uz", short_description: "30 kunda ingliz tili. Oʻquvchilar uchun ilova va bepul diagnostika." })]);
  log.push(["setMyDescription ru", tg_("setMyDescription", { description:
    "Orient English Express: английский за 30 дней 🇬🇧\n\n" +
    "📚 Для учеников: книги A1–B1, слова и упражнения прямо в Telegram.\n" +
    "📞 Для новых: бесплатная диагностика с завучем. Разберём цель, уровень и график.\n\n" +
    "Нажмите «Старт» 👇" })]);
  log.push(["setMyDescription uz", tg_("setMyDescription", { language_code: "uz", description:
    "Orient English Express: 30 kunda ingliz tili 🇬🇧\n\n" +
    "📚 Oʻquvchilar uchun: A1–B1 kitoblar, soʻzlar va mashqlar Telegramning oʻzida.\n" +
    "📞 Yangilar uchun: oʻquv boʻlimi rahbari bilan bepul diagnostika. Maqsad, daraja va jadvalni aniqlaymiz.\n\n" +
    "«Start» tugmasini bosing 👇" })]);
  if (botKeys_().old) {   // старый бот: отвечает «мы переехали»
    log.push(["Старый бот: setWebhook", tg_("setWebhook", { url: hook + "&b=old", allowed_updates: ["message", "callback_query"] }, "old")]);
    log.push(["Старый бот: описание ru", tg_("setMyDescription", { description: tx_("ru", "moved", { bot: MAIN_BOT_USERNAME }) }, "old")]);
    log.push(["Старый бот: описание uz", tg_("setMyDescription", { language_code: "uz", description: tx_("uz", "moved", { bot: MAIN_BOT_USERNAME }) }, "old")]);
  }
  BOT_NOW = "";
  log.forEach(function (x) { console.log(x[0] + ": " + (x[1].ok ? "OK" : JSON.stringify(x[1]))); });
  setupReminders();   // из leads.gs: включает напоминания о диагностике каждые 15 минут
  if (typeof setupDaily == "function") setupDaily();   // из daily.gs: вечерние напоминания и продление
  if (typeof setupReport == "function") setupReport();   // из activity.gs: вечерний отчёт админу
  if (typeof setupHealth == "function") setupHealth();   // из health.gs: самопроверка каждый час
}

function escapeHtml_(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
