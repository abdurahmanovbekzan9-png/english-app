/**
 * ===== Новости центра из Telegram-канала =====
 * Скрипт сам читает публичную страницу канала (t.me/s/...), берёт последние посты
 * и отдаёт их приложению. На главной они показываются в блоке «Новости и акции».
 *
 * Как включить (один раз):
 *   1. Создайте в Apps Script файл news.gs и вставьте в него весь этот код.
 *   2. В Код.gs в функции doGet сразу после строки «const p = e.parameter || {}; ...»
 *      добавьте строку:
 *        if (p.action === "news") return newsResponse();
 *   3. Выберите функцию setupNews и нажмите «Выполнить». Она загрузит посты сразу
 *      и поставит автообновление каждые 3 часа.
 *   4. Развертывание → Управление развертываниями → новая версия.
 *
 * Настройки ниже: какой канал читать, сколько постов показывать и фильтр по хэштегу.
 */
const NEWS_CHANNEL = "orient_english_official"; // имя канала без @
const NEWS_COUNT = 5;                            // сколько последних постов показывать
const NEWS_TAG = "";                             // фильтр: "" = все посты; например "#акция" = только посты с этим хэштегом

/** Запустить один раз вручную: загрузит посты и включит автообновление */
function setupNews() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === "updateNews")
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("updateNews").timeBased().everyHours(3).create();
  const n = updateNews();
  Logger.log("Готово. Загружено постов: " + n);
}

/** Забирает посты из канала и сохраняет их. Вызывается триггером. */
function updateNews() {
  const res = UrlFetchApp.fetch("https://t.me/s/" + NEWS_CHANNEL, { muteHttpExceptions: true, followRedirects: true });
  if (res.getResponseCode() !== 200) throw new Error("Канал не открылся, код " + res.getResponseCode());
  let posts = parseChannel_(res.getContentText());
  if (NEWS_TAG) posts = posts.filter(x => x.text.toLowerCase().indexOf(NEWS_TAG.toLowerCase()) >= 0);
  posts = posts.slice(0, NEWS_COUNT);
  if (!posts.length) return 0; // если пусто, оставляем прошлые новости
  PropertiesService.getScriptProperties().setProperty("NEWS_JSON", JSON.stringify({ at: new Date().toISOString(), posts: posts }));
  return posts.length;
}

/** Ответ для приложения: ?action=news */
function newsResponse() {
  const raw = PropertiesService.getScriptProperties().getProperty("NEWS_JSON");
  const data = raw ? JSON.parse(raw) : { posts: [] };
  data.channel = NEWS_CHANNEL;
  return ContentService.createTextOutput(JSON.stringify({ news: data })).setMimeType(ContentService.MimeType.JSON);
}

/** Разбор страницы t.me/s/канал. Возвращает посты, новые первыми. */
function parseChannel_(html) {
  const out = [];
  const parts = html.split('class="tgme_widget_message_wrap');
  for (let i = 1; i < parts.length; i++) {
    const b = parts[i];
    const id = (b.match(/data-post="[^"\/]+\/(\d+)"/) || [])[1];
    if (!id) continue;
    const tm = b.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    const text = tm ? cleanText_(tm[1]) : "";
    const img = (b.match(/tgme_widget_message_photo_wrap[^>]*background-image:url\('([^']+)'\)/) ||
                 b.match(/tgme_widget_message_video_thumb[^>]*background-image:url\('([^']+)'\)/) || [])[1] || "";
    const date = (b.match(/<time[^>]*datetime="([^"]+)"/) || [])[1] || "";
    const video = /tgme_widget_message_video/.test(b);
    if (!text && !img) continue;
    out.push({ id: id, text: text.slice(0, 500), img: img, video: video, date: date });
  }
  return out.reverse();
}

function cleanText_(h) {
  return h.replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n))
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n").trim();
}
