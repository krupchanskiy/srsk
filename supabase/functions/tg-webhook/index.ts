// ==================== tg-webhook ====================
// Бот-департаментов:
//   • узнаёт автора по нику из карточки вайшнава (привязка создаётся сама);
//   • /start <токен> — явная привязка Telegram к профилю;
//   • бота добавили в чат → чат сам регистрируется;
//   • в чатах департаментов — увидел сумму, дозадал вопросы, записал заявку.
//
// Три вида сообщений (правила Адриана и ВГ, 24.07.2026):
//   • РАСХОД: слово-признак + сумма → списание с подотчёта департамента;
//   • ПЕРЕДАЧА: слово-признак + сумма → в ДРУГОЙ департамент, получателя
//     называют департаментом или именем ответственного, иначе спросим кнопками;
//     а если пишет казначей — это, наоборот, приход департаменту с настоящего
//     счёта, и бот спрашивает, из какой кассы или с какого счёта выдано;
//   • ПОЛУЧЕНИЕ: заявку не создаём вовсе — тегаем казначея, пусть проверит.
//     Иначе одни и те же деньги попали бы в учёт дважды.
//
// Ещё два правила:
//   • валюту спрашиваем ВСЕГДА, если она не названа явно — «1% ошибок
//     дороже, а вопрос вырабатывает привычку указывать валюту» (ВГ);
//   • «на что потрачено» обязательно, но в диалог не входит: без описания
//     заявка не заводится совсем, бот просит переписать сообщение.
//
// Карточка — мини-диалог: вид → кому → валюта → откуда → статья → «Записать».
//
// Бот НИКОГДА не пишет в ядро финмодуля — только в свои таблицы заявок.
// Проведение — только фин-админ во «Входящих».
import { createClient } from "jsr:@supabase/supabase-js@2";
import { ipChatInfo, ipHandleCallback, ipHandleMessage } from "./accounts-chat.ts";

// Порядок проверки важен: получение → передача → расход. «Взял» есть и в
// расходе («взял продукты»), и в получении («взял деньги у Ашиша»), поэтому
// в получении оно распознаётся только с уточнением: «взял у…», «взял деньги».
const RECEIPT_WORDS =
  /получ|приня[лт]|при[её]м касс|забрал|вн[её]с|пришл[оаи]|приход|поступил|взял[аи]?\s+(деньги|у\s)/i;
const TRANSFER_WORDS =
  /выда(л|ла|ли|ть|ю|но)|передал|передач|передать|отдал|отдать|вручил|скинул/i;
const EXPENSE_WORDS =
  /купи|купл|покуп|оплат|заплат|потрат|трат|расход|взял|заказ|закуп|приобре|отоварил|скупил|съездил за|чек|сч[её]т|затрат|издержк|убыток|услуг|продлил|зарплат|плат[её]ж/i;

const CURRENCIES: Record<string, string> = { INR: "₹", RUB: "₽", USD: "$", EUR: "€" };

// Названия валют. Границы слова через \b не годятся: в JS \w — только латиница,
// поэтому «300 руб» раньше не распознавалось как валюта вообще.
const CUR_WORDS = "[₹₽$€]|usd|eur|inr|rub|rs|руб\\p{L}*|рупи\\p{L}*|долл\\p{L}*|евро";
// Только обычный пробел как разделитель тысяч («20 000») — не \s: он матчит и
// перенос строки, из-за чего «...28/09/2026\n12000₽» склеивалось в 202612000
// (дата с новой строки + сумма). Баг ВГ 16.09.2026.
// Неразрывные и узкие пробелы подставляет телефон: «8 310» читалось как 310 (ВГ 02.11.2026).
// Точка или запятая перед РОВНО тремя цифрами — разделитель тысяч, а не пайсы
// (их не больше двух): «6.799» = 6799, «1,50,000» = 150000 (ВГ 19.11.2026).
const NUM_THOUSANDS = "\\d{1,3}(?:[.,]\\d{2,3})*[.,]\\d{3}(?!\\d)";
const NUM = `${NUM_THOUSANDS}|\\d[\\d \\u00A0\\u2000-\\u200A\\u202F\\u205F\\u3000]{0,9}\\d|\\d`;
const AMT = `(${NUM})(?:[.,](\\d{1,2}))?(?![\\d])`;
const amtValue = (int: string, frac?: string) =>
  parseFloat(int.replace(/[\s.,]/g, "") + (frac ? "." + frac : ""));

// Числа, которые описывают не деньги, а количество, вес, объём, время, дату:
// «300шт», «5 кг», «2 л», «14:30», «28/09/2026», «10%». Заменяем их пробелами
// той же длины — позиции остальных чисел не сдвигаются, поэтому «сырой» кусок
// суммы (raw) по-прежнему находится в исходном тексте (решение ВГ 21.09.2026:
// «200 стаканчики для десертов 300шт» — 300 это штуки, а не деньги).
const QTY_UNITS =
  "шт|штук\\p{L}*|кг|килограмм\\p{L}*|гр|грамм\\p{L}*|г|л|литр\\p{L}*|мл|м|см|мм|метр\\p{L}*|"
  + "упак\\p{L}*|пач\\p{L}*|банк\\p{L}*|короб\\p{L}*|бутыл\\p{L}*|мешк\\p{L}*|мешок|пар[аы]?|"
  + "компл\\p{L}*|чел\\p{L}*|person\\p{L}*|pax|дн\\p{L}*|день|раз\\p{L}*|год\\p{L}*|%|процент\\p{L}*|дюжин\\p{L}*";
function maskNonMoney(text: string): string {
  const blank = (m: string) => " ".repeat(m.length);
  return text
    // даты и время: 28/09/2026, 28.09.26, 2026-09-28, 14:30, 14:30:59
    // и короткие «28/10», «22-24/10»: иначе «за 28/10 27150» склеивалось в 1027150
    .replace(/\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}(?::\d{2})?|(?:\d{1,2}-)?\d{1,2}\/\d{1,2}(?![\d/])/g, blank)
    // «25.10 500»: день.месяц перед числом склеивался в 10500. Без числа следом это сумма: «12.50 ₹»
    .replace(/(?<![\d.,])(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])(?=[ \t\u00A0\u2000-\u200A\u202F\u205F\u3000]+\d)/g, blank)
    // число + единица измерения/счёта (единица не должна быть началом другого слова)
    .replace(new RegExp(`(?:${NUM})(?:[.,]\\d{1,2})?[ \\t]*(?:${QTY_UNITS})(?![\\p{L}])`, "giu"), blank);
}

// «Весомые» числа-кандидаты (>=100) без десятичных долей и множителей —
// то, что вообще может быть суммой, а не количеством («5 кг») или временем
// («14:30», оба конца < 100). Используется и для эвристики «это список трат»
// (looksLikeList), и для карточки «какая из этих цифр сумма?» (needs_amount).
function bigCandidates(text: string): number[] {
  const all = [...maskNonMoney(text).matchAll(new RegExp(AMT, "gu"))]
    .map((m) => amtValue(m[1], m[2]))
    .filter((n) => Number.isFinite(n) && n >= 100);
  return [...new Set(all)];
}

// В сообщении обычно несколько чисел: «5 кг риса 340», «в 14:30 купил на 500».
// Порядок разбора — от самого надёжного признака к самому слабому:
//   1) «20к», «20 тыс» — множитель тысяч («20 кг» не считается: после «к» буква);
//   2) число рядом с названной валютой — «340 ₹»;
//   3) ровно одно «весомое» число во всём сообщении — берём его;
//   4) несколько «весомых» чисел и ни одно не привязано к валюте — не гадаем,
//      спрашиваем в карточке (решение ВГ 16.09.2026: раньше молча бралось
//      последнее число, и «...28/09/2026\n12000₽» без правки (450) могло
//      увести дату вместо суммы).
function parseMoney(rawText: string): { amount: number | null; raw: string; candidates?: number[] } | null {
  const text = maskNonMoney(rawText);
  const k = text.match(new RegExp(`${AMT}\\s*(?:к|тыс\\p{L}*)(?![\\p{L}])`, "iu"));
  if (k) {
    const n = amtValue(k[1], k[2]) * 1000;
    return n > 0 ? { amount: n, raw: k[0] } : null;
  }
  const c = text.match(new RegExp(`${AMT}\\s*(?:${CUR_WORDS})(?![\\p{L}])`, "iu"));
  if (c) {
    const n = amtValue(c[1], c[2]);
    return n > 0 ? { amount: n, raw: c[0] } : null;
  }

  const all = [...text.matchAll(new RegExp(AMT, "gu"))];
  if (!all.length) return null;

  const big = bigCandidates(text);
  if (big.length >= 2) return { amount: null, raw: "", candidates: big.slice(0, 4) };

  // Проверка «сумма положительная» — раньше стояла только в этой ветке, и
  // «купил овощи 0 ₹» доходило до заявки: там ограничение БД (amount > 0)
  // роняло вставку, и бот молча не отвечал вообще.
  // Ровно одно «весомое» число — сумма именно оно, а не последнее в тексте:
  // «Расход 720, спрей от ос, 2 шт.» брало «2» из «2 шт.» (баг 20.09.2026).
  // Если весомых нет вовсе («2 кг риса 90») — по-прежнему берём последнее.
  const m = big.length === 1
    ? all.find((x) => amtValue(x[1], x[2]) === big[0]) ?? all[all.length - 1]
    : all[all.length - 1];
  const n = amtValue(m[1], m[2]);
  return n > 0 ? { amount: n, raw: m[0] } : null;
}
// ---------- заказ от бота SRSK Curator (ВГ 31.12.2026) ----------
// Строки «Заказал / Отдел / Сумма / Заказ №N / Выполнил / Статья». Сумма — только из
// строки «Сумма»: номер заказа и числа из названий товаров деньгами не считаются.
// Тот же разбор — в fin-inbox.js.
function orderFields(text: string): Record<string, string> | null {
  const f: Record<string, string> = {};
  let key = "";
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const m = line.match(/^\s*(Заказал|Отдел|Сумма|Заказ|Выполнил|Статья)\s*(№\s*\d+)?\s*:\s*(.*)$/i);
    if (m) { key = m[1].toLowerCase(); f[key] = [m[2], m[3]].filter(Boolean).join(" ").trim(); }
    else if (key && line.trim()) f[key] += " " + line.trim();
  }
  return "заказ" in f && "выполнил" in f && "отдел" in f ? f : null;
}
function orderAmount(f: Record<string, string>): number | null {
  const m = (f["сумма"] ?? "").match(new RegExp(AMT, "u"));
  const n = m ? amtValue(m[1], m[2]) : 0;
  return n > 0 ? n : null;
}
// «Выполнил» куратор пишет латиницей, в карточках — кириллица
const ORDER_EXECUTORS: [RegExp, string][] = [[/vamshi|вамши/i, "Вамши%"], [/akshara|акшар/i, "Акшара%"]];

// Перед суммой вплотную стоит ещё число — возможно, прочитан только хвост: «8 310» → 310;
// или сумма прочитана из «6.799» как тысячи — тоже показать человеку.
// Возвращает этот кусок текста для предупреждения. Та же проверка — в fin-inbox.js.
function suspiciousAmount(rawText: string, amount: number | null): string | null {
  if (!rawText || !amount || orderFields(rawText)) return null;
  const text = rawText.replace(/\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}(?::\d{2})?|(?:\d{1,2}-)?\d{1,2}[./]\d{1,2}(?![\d./])/g, " ");
  const m = text.match(new RegExp(`\\d+[^\\p{L}\\d\\n\\r%]{1,2}${Math.trunc(amount)}(?!\\d)`, "u"));
  if (m) return m[0];
  const th = [...text.matchAll(/(?<![\d.,])\d{1,3}(?:[.,]\d{2,3})*[.,]\d{3}(?!\d)/g)]
    .find((x) => x[0].replace(/[.,]/g, "") === String(Math.trunc(amount)));
  return th ? th[0] : null;
}
// Другие суммы в том же сообщении: «15000 з/п Алене\n1500 такси» — на «какая сумма?»
// выбрали 1500, и 15 000 так и не попали в учёт (ВГ 19.11.2026). Заявка проводит одну
// сумму — прямо говорим, что остальное отдельным сообщением. Числа, приклеенные к
// буквам (рейс «AI2026»), и годы («зима 2027») не считаются. Если сумма написана рядом
// с валютой («8718 рупий на 300 стаканчиков») — она явная, прочие числа считаем
// количеством и не тревожим. Та же проверка — в fin-inbox.js.
function otherAmounts(rawText: string, amount: number | null): number[] {
  if (!rawText || !amount || orderFields(rawText)) return [];
  const text = maskNonMoney(rawText);
  const withCur = [...text.matchAll(new RegExp(`${AMT}\\s*(?:${CUR_WORDS})(?![\\p{L}])`, "giu"))];
  if (withCur.some((m) => amtValue(m[1], m[2]) === Number(amount))) return [];
  const nums = [...text.matchAll(new RegExp(`(?<![\\p{L}\\d.,])${AMT}`, "gu"))]
    .map((m) => amtValue(m[1], m[2]))
    .filter((n) => Number.isFinite(n) && n >= 100 && n !== Number(amount) && !(n >= 2020 && n <= 2039));
  return [...new Set(nums)];
}
// Валюта только если названа ЯВНО. Иначе null — бот спросит (решение ВГ).
function parseCurrency(text: string): string | null {
  if (/[$]|usd|долл/i.test(text)) return "USD";
  if (/[€]|eur|евро/i.test(text)) return "EUR";
  if (/[₽]|руб|rub/i.test(text)) return "RUB";
  if (/[₹]|рупи|inr|\brs\b/i.test(text)) return "INR";
  return null;
}
// Наличные или безналичные — чтобы сузить список счетов казначею.
// null — в сообщении не сказано, покажем все счета этой валюты.
function detectCash(text: string): boolean | null {
  if (/налич|кэш|\bcash\b|из кассы/i.test(text)) return true;
  if (/перевод|безнал|на карт|картой|по сч[её]ту|банк/i.test(text)) return false;
  return null;
}
// «На что» вытаскиваем из самого сообщения: убираем сумму и валюту, остальное
// и есть описание. «Купил овощи 500 рупий» → «Купил овощи». Если после чистки
// букв почти не осталось («500», «300 руб») — вернём null, и заявки не будет.
function parsePurpose(text: string, amountRaw: string): string | null {
  const s = text
    .replace(amountRaw, " ")
    .replace(new RegExp(`(?<![\\p{L}])(?:${CUR_WORDS})(?![\\p{L}])`, "giu"), " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—:,.;]+|[\s\-–—:,.;]+$/g, "")
    .slice(0, 200);
  return /\p{L}{3,}/u.test(s) ? s : null;
}

// Сообщения шлём с parse_mode HTML, а внутрь попадает текст людей. Без этого
// «купил 5 < 10» или «R&D» ломают разметку — Telegram отклоняет всё сообщение.
const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Сверка кнопками-цифрами (930), все валюты по очереди и «должно быть» сразу (931)
// Раскладка как на телефоне (ВГ 20.12): цифры блоком, «000 0 ⌫», внизу цветная строка управления —
// ✖ Отмена красная слева, ⏭ Пропустить синяя (только если валют больше одной), ✅ Готово зелёная справа.
// style — Bot API 9.4; старые версии Телеграма показывают кнопки без цвета.
function reconcileKeyboard(v: any) {
  const k = (text: string, key: string, style?: string) => ({ text, callback_data: `rk:${key}`, ...(style ? { style } : {}) });
  return {
    inline_keyboard: [
      [k("1", "1"), k("2", "2"), k("3", "3")],
      [k("4", "4"), k("5", "5"), k("6", "6")],
      [k("7", "7"), k("8", "8"), k("9", "9")],
      [k("000", "000"), k("0", "0"), k("⌫", "b")],
      [k("✖ Отмена", "x", "danger"), ...(v.steps > 1 ? [k("⏭ Пропустить", "s", "primary")] : []), k("✅ Готово", "ok", "success")],
    ],
  };
}
function reconcileText(v: any, tgId: number): string {
  const done: string[] = v.results ?? [];
  return `🧮 <b>Сверка: ${esc(v.department)} — ${esc(v.currency_label)}</b>`
    + (v.steps > 1 ? ` · ${v.step} из ${v.steps}` : "") + "\n"
    + (done.length ? done.map((l) => esc(l)).join("\n") + "\n" : "")
    + `<a href="tg://user?id=${tgId}">${esc(v.person_name)}</a>, пересчитайте, пожалуйста, `
    + `${esc(String(v.currency_label).split(" ")[0])}, которые сейчас у вас на руках, и наберите сумму кнопками ниже, потом «✅ Готово».\n\n`
    + (v.owed_shown
      ? `По учёту: денег на руках быть не должно — ШРСК должен департаменту ${esc(v.owed_shown)}. Если на руках ничего нет — наберите 0.\n`
      : `По учёту должно быть: <b>${esc(v.expected_shown)}</b>\n`)
    + (v.pending_shown ? `(уже вычтены заявки, которые ждут проведения: ${esc(v.pending_shown)})\n` : "")
    + `Насчитали: ${v.typed_shown ? `<b>${esc(v.typed_shown)}</b>` : "—"}`
    + (v.next_label ? `\n\nДальше: ${esc(v.next_label)}` : "");
}

// Перечень трат одним сообщением: «За навоз 1400р, удобрения 580р, топливо 200р».
// Сумму мы берём последнюю (по-русски её обычно пишут в конце), и для такого
// перечня это неверно — в учёт уйдёт 200 вместо 2180. Угадывать итог нельзя:
// «5 кг риса 340» — тоже два числа, но сумма одна. Поэтому не меняем выбор, а
// честно предупреждаем в карточке, чтобы человек проверил до подтверждения.
// Найдено при сквозной проверке 29.07.2026 на реальном сообщении из чата.
function looksLikeList(rawText: string): boolean {
  const text = maskNonMoney(rawText);
  // NUM содержит альтернативу, поэтому его обязательно брать в группу: иначе `|`
  // разрывает весь шаблон и в счёт попадают числа вообще, включая «14:30».
  const withCurrency = [...text.matchAll(
    new RegExp(`(?:${NUM})(?:[.,]\\d{1,2})?\\s*(?:${CUR_WORDS})(?![\\p{L}])`, "giu"))].length;
  if (withCurrency > 1) return true;
  // Либо три и более «денежных» числа: мелочь вроде «5 кг» и время «14:30» не считаются
  const bigNumbers = [...text.matchAll(new RegExp(`(?<![\\d:.,])(?:${NUM})(?![\\d:.,])`, "gu"))]
    .map((m) => parseFloat(m[0].replace(/[\s.,]/g, "")))
    .filter((n) => Number.isFinite(n) && n >= 100);
  return bigNumbers.length >= 3;
}

// Вкушающие и заезды/выезды: детализация скрыта целиком и раскрывается кнопкой
// (просьба ВГ 25.09.2026 — свёрнутая цитата Телеграма оставляла видными 3 строки).
// Формат совпадает с утренними/вечерними сводками в базе:
//   eat:<1|0>:<дата>:<p|s>        — кухня (tg_kitchen_morning, /сколько);
//   arr:<1|0>:<дата>:<plan|in|out> — ресепшен (tg_reception_evening, /приезд, /выезд).
const detailKeyboard = (action: string, expand: boolean, iso: string, kind: string) => ({
  inline_keyboard: [[{
    text: expand ? "Подробнее" : "Свернуть",
    callback_data: `${action}:${expand ? 1 : 0}:${iso}:${kind}`,
  }]],
});

Deno.serve(async (req) => {
  const supa = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  const { data: secret } = await supa.rpc("tg_webhook_secret");
  if (!secret || req.headers.get("x-telegram-bot-api-secret-token") !== secret) {
    return new Response("forbidden", { status: 403 });
  }
  let update: any;
  try { update = await req.json(); } catch { return new Response("ok"); }

  const { data: token } = await supa.rpc("tg_bot_token");
  // Если сообщение пришло из темы, отвечаем в неё же: иначе ответ бота падает
  // в общий раздел чата и разговор рвётся пополам.
  let replyThread: number | undefined;
  const tg = (method: string, body: any) => {
    if (method === "sendMessage" && replyThread !== undefined && body?.message_thread_id === undefined) {
      body = { ...body, message_thread_id: replyThread };
    }
    return fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }).then((r) => r.json()).then((j) => {
      // ответ Телеграма с ошибкой — в лог функции, иначе причину не найти
      if (j && !j.ok) console.error(`tg ${method}: ${j.description ?? "error"}`);
      return j;
    }).catch((e) => { console.error(`tg ${method}: ${e}`); return null; });
  };

  // Убрать отработавшую карточку. Телеграм даёт удалять только сообщения
  // моложе 48 часов — у более старых снимаем хотя бы кнопки, иначе нажатие
  // ничего не меняет (замечание ВГ 22.10.2026).
  async function dropCard(m: any) {
    const r = await tg("deleteMessage", { chat_id: m.chat.id, message_id: m.message_id });
    if (!r?.ok) {
      await tg("editMessageReplyMarkup", { chat_id: m.chat.id, message_id: m.message_id, reply_markup: { inline_keyboard: [] } });
    }
  }

  async function treasurer() {
    const { data } = await supa.rpc("tg_treasurer");
    return Array.isArray(data) ? data[0] : data;
  }

  // Карточка-диалог: показывает, что уже понято, и спрашивает недостающее
  async function renderCard(chatId: number, messageId: number | null, draftId: string, st: any, replyTo?: number, opts?: { fullList?: boolean }): Promise<void> {
    const sym = st.currency ? CURRENCIES[st.currency] ?? st.currency : "";
    // Строка «что уже известно» растёт по ходу диалога, чтобы человек видел,
    // что именно он подтверждает. Сумма ещё не выбрана (needs_amount) — её
    // просто нет в строке, а не "null".
    const known = [
      st.amount != null ? `${st.amount}${sym ? " " + sym : ""}` : null,
      st.category ? esc(st.category) : null,
      st.source_account ? `откуда: ${esc(st.source_account)}` : null,
    ].filter(Boolean).join(" · ");
    const doubt = suspiciousAmount(st.raw_text, st.amount);
    const others = st.amount != null ? otherAmounts(st.raw_text, st.amount) : [];
    const othersLine = others.length
      ? `\n⚠️ <b>В сообщении есть ещё ${others.length > 1 ? "суммы" : "сумма"}:</b> ${others.map((n) => n.toLocaleString("ru-RU")).join(", ")}`
        + ` — в эту заявку ${others.length > 1 ? "они не войдут" : "она не войдёт"}, запишется только ${st.amount}.`
        + ` Если это отдельная трата — пришлите её отдельным сообщением.`
      : "";
    const amountLine = `${known}\n<i>${esc(st.raw_text)}</i>`
      + (doubt ? `\n⚠️ <b>Проверьте сумму:</b> в сообщении «${esc(doubt)}», я прочитал ${st.amount}.` : "")
      + othersLine;
    let head: string;
    let keyboard: any[][];
    // Подсказка «как писать в следующий раз, чтобы я не переспрашивал» —
    // только там, где есть конкретный рецепт (просьба ВГ 16.09.2026).
    let hint: string | null = null;
    const rows = (btns: any[]) => {
      const out: any[][] = [];
      for (let i = 0; i < btns.length; i += 2) out.push(btns.slice(i, i + 2));
      return out;
    };

    if (st.needs_amount) {
      // Несколько «весомых» чисел и ни одно не рядом с валютой — не гадаем,
      // спрашиваем. Сумма — ПЕРВЫЙ вопрос: валюта рядом с неверно угаданным
      // числом только путает (решение ВГ 16.09.2026).
      const candidates = bigCandidates(st.raw_text).slice(0, 4);
      head = `🤔 <b>Какая сумма?</b>`;
      hint = "💡 В следующий раз пишите сумму рядом со значком или словом валюты (12000₹ или 12000 рублей) — так я не перепутаю её с датой или другим числом.";
      keyboard = rows(candidates.map((n) => ({
        text: n.toLocaleString("ru-RU"),
        callback_data: `m:${n}:${draftId}`,
      })));
      keyboard.push([{ text: "📥 Приход", callback_data: `rcpt:${draftId}` }]);
      keyboard.push([{ text: "✖️ Не про деньги", callback_data: `no:${draftId}` }]);
    } else if (st.needs_kind) {
      head = `🤔 <b>Что это за сумма?</b>`;
      keyboard = [[
        { text: "💸 Расход", callback_data: `k:expense:${draftId}` },
        { text: "🔁 Передача", callback_data: `k:transfer:${draftId}` },
      ], [{ text: "📥 Приход", callback_data: `rcpt:${draftId}` }],
      [{ text: "✖️ Не про деньги", callback_data: `no:${draftId}` }]];
    } else if (st.needs_target) {
      const { data: depts } = await supa.rpc("tg_list_departments", { p_exclude: null });
      head = `🔁 <b>Кому передаём?</b>`;
      keyboard = rows((depts ?? []).map((d: any) => ({ text: d.name, callback_data: `t:${d.id.slice(0, 8)}:${draftId}` })));
      keyboard.push([{ text: "✖️ Отмена", callback_data: `no:${draftId}` }]);
    } else if (st.needs_currency) {
      head = `💱 <b>В какой валюте?</b>`;
      keyboard = [[
        { text: "₹ Рупии", callback_data: `c:INR:${draftId}` },
        { text: "₽ Рубли", callback_data: `c:RUB:${draftId}` },
      ], [
        { text: "$ Доллары", callback_data: `c:USD:${draftId}` },
        { text: "€ Евро", callback_data: `c:EUR:${draftId}` },
      ], [{ text: "✖️ Не про деньги", callback_data: `no:${draftId}` }]];
    } else if (st.needs_source) {
      // Казначей выдаёт с настоящего счёта. Если в сообщении сказано «наличкой»
      // или «переводом» — показываем только подходящие; если таких нет, лучше
      // показать все, чем упереться в пустой список.
      // Свой подотчёт департамента идёт первым: перевод из чата завода
      // списывается со счёта завода, а не с общей кассы (просьба ВГ 03.08.2026).
      const cash = detectCash(st.raw_text);
      const src = { p_currency: st.currency, p_department: st.department_id ?? null };
      let { data: accs } = await supa.rpc("tg_list_source_accounts", { ...src, p_cash: cash });
      if (!accs?.length && cash !== null) {
        ({ data: accs } = await supa.rpc("tg_list_source_accounts", { ...src, p_cash: null }));
      }
      // Счёт в этой валюте один — выбирать не из чего, ставим сами и показываем
      // его в карточке: подтверждение всё равно за человеком.
      if (accs?.length === 1) {
        const { data: st2 } = await supa.rpc("tg_patch_draft", { p_id: draftId, p: { source_account_id: accs[0].id } });
        if (st2?.ok) return await renderCard(chatId, messageId, draftId, st2, replyTo);
      }
      head = accs?.length
        ? `🏦 <b>Откуда выдаём?</b>`
        : `🏦 <b>Нет активного счёта в этой валюте</b> — заведите счёт в системе.`;
      keyboard = rows((accs ?? []).map((a: any) => ({ text: a.name, callback_data: `a:${a.id.slice(0, 8)}:${draftId}` })));
      keyboard.push([{ text: "✖️ Отмена", callback_data: `no:${draftId}` }]);
    } else if (st.needs_category) {
      // Набор статей зависит от департамента чата: у кого он свой — тот и
      // видит свой, у остальных общий (просьба ВГ, 26.07.2026).
      const { data: cats } = await supa.rpc("tg_list_expense_categories", { p_chat: chatId });
      const list: any[] = cats ?? [];
      // Сначала угадываем статью по словам сообщения (925): «Похоже на …» с одной
      // кнопкой «Да». Только из списка этого чата; «Другая статья» — весь список.
      let guess: any = null;
      if (!opts?.fullList) {
        const { data: g } = await supa.rpc("fin_guess_category", { p_text: st.raw_text, p_department: st.department_id ?? null });
        guess = (g ?? []).find((x: any) => x.allowed && list.some((c: any) => c.id === x.category_id)) ?? null;
      }
      if (guess) {
        head = `🏷 <b>Похоже на «${esc(guess.name)}»</b> — верно?`;
        hint = (guess.hint ? `ℹ️ ${esc(guess.hint)}
` : "") + `<i>Подсказал по слову «${esc(guess.word)}».</i>`;
        keyboard = [
          [{ text: `✅ Да, ${guess.name}`, callback_data: `s:${guess.category_id.slice(0, 8)}:${draftId}` }],
          [{ text: "📋 Другая статья", callback_data: `sl:${draftId}` }],
          [{ text: "✖️ Не про деньги", callback_data: `no:${draftId}` }],
        ];
      } else {
        // Под вопросом — что к какой статье относится (просьба ВГ 19.12.2026)
        head = `🏷 <b>Какая это статья расходов?</b>`;
        hint = list.filter((c: any) => c.hint).map((c: any) => `• <b>${esc(c.name)}</b> — ${esc(c.hint)}`).join("\n") || null;
        // «Прочее» — через переспрос: такие траты потом разбирают вручную
        keyboard = rows(list.map((c: any) => ({
          text: c.name,
          callback_data: `${c.code === "dept_other" ? "so" : "s"}:${c.id.slice(0, 8)}:${draftId}`,
        })));
        keyboard.push([{ text: "✖️ Не про деньги", callback_data: `no:${draftId}` }]);
      }
    } else {
      head = st.kind === "transfer"
        ? `🔁 <b>Передать в «${esc(st.target_department)}»?</b>`
        : `💸 <b>Записать расход по «${esc(st.department)}»?</b>`;
      keyboard = [[
        { text: "✅ Записать", callback_data: `ok:${draftId}` },
        { text: "✖️ Не надо", callback_data: `no:${draftId}` },
      ]];
    }

    const body = {
      chat_id: chatId, parse_mode: "HTML",
      text: `${head}\n${amountLine}${hint ? `\n\n${hint}` : ""}`,
      reply_markup: { inline_keyboard: keyboard },
    };
    if (messageId) {
      await tg("editMessageText", { ...body, message_id: messageId });
    } else {
      // Запоминаем карточку сразу: раньше её id сохранялся только при нажатии
      // кнопки, и у «молчаливых» заявок — тех самых, кому потом идут напоминания —
      // ссылки на кнопки не было (замечание Адриана, 30.07.2026).
      const sent = await tg("sendMessage", { ...body, reply_to_message_id: replyTo });
      const cardId = sent?.result?.message_id;
      if (cardId) await supa.rpc("tg_set_card_message", { p_id: draftId, p_message_id: cardId });
    }
  }

  // Записанная заявка: карточка сжимается в строку с кнопками «Изменить / Удалить»,
  // пока заявку не провели (807, решение ВГ 19.11.2026). После проведения или
  // отклонения на сайте строку убирает база (триггер tg_drafts_resolved_drop_card).
  async function renderSaved(chatId: number, messageId: number | null, draftId: string, replyTo?: number): Promise<any> {
    const { data: s } = await supa.rpc("tg_draft_summary", { p_id: draftId });
    if (!s?.ok) return null;
    const sym = s.currency ? CURRENCIES[s.currency] ?? s.currency : "";
    const parts = [
      `${Number(s.amount).toLocaleString("ru-RU")}${sym ? " " + sym : ""}`,
      s.kind === "transfer" && s.target_department ? `→ ${esc(s.target_department)}` : null,
      s.category ? esc(s.category) : null,
      s.source_account ? `откуда: ${esc(s.source_account)}` : null,
    ].filter(Boolean).join(" · ");
    return await tg(messageId ? "editMessageText" : "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      ...(messageId ? { message_id: messageId } : { reply_to_message_id: replyTo }),
      text: `✅ <b>Записано:</b> ${parts}`,
      reply_markup: { inline_keyboard: [[
        { text: "✏️ Изменить", callback_data: `de:${draftId}` },
        { text: "🗑 Удалить", callback_data: `dd:${draftId}` },
      ]] },
    });
  }

  // ---------- /мои — выписка держателя (898–899, ВГ 18.12.2026) ----------
  // Одно сообщение, период меняется кнопками (editMessageText): «С последней сверки»
  // (по умолчанию, если сверка была), календарный месяц с «◀ прошлый», всё время.
  // Переключать может любой — выписка остаётся того, кто её запросил (id в callback_data);
  // «🧮 Сверить» — только он сам.
  // view: "s" — с последней сверки, "a" — всё время, число — месяц (0 текущий, −1 прошлый…)
  const МЕСЯЦЫ = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
  async function myStatement(chatId: number, personId: string, view: string, messageId?: number, replyTo?: number) {
    const offset = view === "a" || view === "s" ? null : Number(view);
    const { data: r } = await supa.rpc("tg_my_statement", {
      p_chat: chatId, p_person: personId, p_month_offset: view === "s" ? 0 : offset, p_since_reconcile: view === "s",
    });
    if (!r?.ok) return;
    const btn = (text: string, v: string) => ({ text, callback_data: `my:${v}:${personId}` });
    const keyboard: any[] = [];
    if (r.mode === "month") {
      const off = offset ?? 0;
      const from = new Date(String(r.month_from).slice(0, 10) + "T00:00:00");
      const row = [btn(`◀ ${МЕСЯЦЫ[(from.getMonth() + 11) % 12]}`, String(off - 1))];
      if (off < 0) row.push(btn(`${МЕСЯЦЫ[(from.getMonth() + 1) % 12]} ▶`, String(off + 1)));
      keyboard.push(row, [...(r.has_recon ? [btn("С последней сверки", "s")] : []), btn("Всё время", "a")]);
    } else if (r.mode === "all") {
      keyboard.push([...(r.has_recon ? [btn("С последней сверки", "s")] : []), btn("Этот месяц", "0")]);
    } else {
      keyboard.push([btn("Этот месяц", "0"), btn("Всё время", "a")]);
    }
    const curs: string[] = r.currencies ?? [];
    if (curs.length) {
      // одна кнопка: сверка ведёт по всем валютам по очереди (931)
      keyboard.push([{ text: "🧮 Сверить", callback_data: `rs:${curs[0]}:${personId}` }]);
    }
    const body = { chat_id: chatId, parse_mode: "HTML", text: r.text, reply_markup: { inline_keyboard: keyboard } };
    if (messageId) await tg("editMessageText", { ...body, message_id: messageId });
    else await tg("sendMessage", { ...body, reply_to_message_id: replyTo });
  }

  // ---------- /сводка — месяц по департаменту (900, ВГ 18.12.2026), кнопки ◀ месяц ▶ ----------
  async function deptSummary(chatId: number, offset: number, messageId?: number, replyTo?: number) {
    const { data: r } = await supa.rpc("tg_dept_summary", { p_chat: chatId, p_month_offset: offset });
    if (!r?.ok) return;
    const from = new Date(String(r.month_from).slice(0, 10) + "T00:00:00");
    const row = [{ text: `◀ ${МЕСЯЦЫ[(from.getMonth() + 11) % 12]}`, callback_data: `sv:${offset - 1}` }];
    if (offset < 0) row.push({ text: `${МЕСЯЦЫ[(from.getMonth() + 1) % 12]} ▶`, callback_data: `sv:${offset + 1}` });
    const body = { chat_id: chatId, parse_mode: "HTML", text: r.text, reply_markup: { inline_keyboard: [row] } };
    if (messageId) await tg("editMessageText", { ...body, message_id: messageId });
    else await tg("sendMessage", { ...body, reply_to_message_id: replyTo });
  }

  // Нажать «Изменить / Удалить» может автор заявки и казначей
  async function canAuthorEdit(s: any, cq: any): Promise<boolean> {
    if (s?.tg_user_id === cq.from.id) return true;
    const tre = await treasurer();
    if (!tre?.vaishnava_id) return false;
    const { data: who } = await supa.rpc("tg_resolve_user", { p_user: cq.from.id, p_username: cq.from.username ?? null });
    const clicker = Array.isArray(who) ? who[0] : who;
    return clicker?.vaishnava_id === tre.vaishnava_id;
  }

  // ---------- бота добавили/убрали из чата ----------
  if (update.my_chat_member) {
    const cm = update.my_chat_member;
    await supa.rpc("tg_note_chat", {
      p: {
        chat_id: cm.chat?.id ?? null, title: cm.chat?.title ?? null,
        chat_type: cm.chat?.type ?? null, bot_status: cm.new_chat_member?.status ?? null,
        is_forum: cm.chat?.is_forum ?? false,
      },
    });
    return new Response("ok");
  }

  // ---------- нажатия на карточке ----------
  if (update.callback_query) {
    const cq = update.callback_query;
    console.log(`callback ${cq.data} from ${cq.from?.id} chat ${cq.message?.chat?.id}`);
    const parts = (cq.data || "").split(":");
    const action = parts[0];
    const msg = cq.message;

    // Чат счетов ИП (800): свои кнопки, свои ответы на нажатие
    if (action === "ip") {
      await ipHandleCallback({ supa, tg, esc, parseMoney, looksLikeList }, cq, parts);
      return new Response("ok");
    }

    // /мои: смена периода (898–899)
    if (action === "my") {
      const v = parts[1];
      if (parts[2] && (v === "a" || v === "s" || Number.isInteger(Number(v)))) {
        await myStatement(msg.chat.id, parts[2], v, msg.message_id);
      }
      await tg("answerCallbackQuery", { callback_query_id: cq.id });
      return new Response("ok");
    }

    // /сводка: смена месяца (900)
    if (action === "sv") {
      const off = Number(parts[1]);
      if (Number.isInteger(off) && off <= 0) await deptSummary(msg.chat.id, off, msg.message_id);
      await tg("answerCallbackQuery", { callback_query_id: cq.id });
      return new Response("ok");
    }

    // /мои: «🧮 Сверить» (899) — только сам держатель; дальше ждём от него сумму числом
    if (action === "rs") {
      const { data: st } = await supa.rpc("tg_reconcile_start", {
        p_chat: msg.chat.id, p_tg_user: cq.from.id, p_person: parts[2], p_currency: parts[1],
      });
      if (!st?.ok) {
        await tg("answerCallbackQuery", {
          callback_query_id: cq.id, show_alert: true,
          text: st?.error === "not_owner"
            ? "Это не ваша выписка: сверить может только тот, у кого эти деньги на руках."
            : "Не получилось начать сверку.",
        });
        return new Response("ok");
      }
      // Сумму набирают кнопками-цифрами под этим сообщением (930), валюты по очереди (931).
      // Всплывающее поле (ForceReply) оставляло подсказку в поле ввода после крестика (ВГ 20.12).
      const { data: v } = await supa.rpc("tg_reconcile_view", { p_chat: msg.chat.id, p_tg_user: cq.from.id });
      if (!v) { await tg("answerCallbackQuery", { callback_query_id: cq.id, show_alert: true, text: "Не получилось начать сверку." }); return new Response("ok"); }
      const sent = await tg("sendMessage", {
        chat_id: msg.chat.id, reply_to_message_id: msg.message_id, parse_mode: "HTML",
        ...(msg.message_thread_id ? { message_thread_id: msg.message_thread_id } : {}),
        text: reconcileText(v, cq.from.id), reply_markup: reconcileKeyboard(v),
      });
      const pid = sent?.result?.message_id;
      if (pid) await supa.rpc("tg_reconcile_set_prompt", { p_chat: msg.chat.id, p_tg_user: cq.from.id, p_message_id: pid });
      await tg("answerCallbackQuery", { callback_query_id: cq.id });
      return new Response("ok");
    }

    // Клавиатура сверки (930/931): цифры, ⌫, ✅ Готово, ⏭ Пропустить, ✖ Отмена — только тот, кто начал сверку
    if (action === "rk") {
      const { data: r } = await supa.rpc("tg_reconcile_key", {
        p_chat: msg.chat.id, p_tg_user: cq.from.id, p_message_id: msg.message_id, p_key: parts[1],
      });
      if (!r?.ok) {
        if (r?.error === "stale") {
          // сверку начали заново или она закрыта — убираем мёртвую клавиатуру
          await tg("editMessageReplyMarkup", { chat_id: msg.chat.id, message_id: msg.message_id, reply_markup: { inline_keyboard: [] } });
        }
        await tg("answerCallbackQuery", {
          callback_query_id: cq.id, show_alert: true,
          text: r?.error === "not_owner" ? "Это не ваша сверка: набирать сумму может только тот, кто нажал «🧮 Сверить»."
            : r?.error === "empty" ? "Сначала наберите сумму кнопками-цифрами."
            : "Эта сверка уже не действует. Чтобы сверить — нажмите «🧮 Сверить» ещё раз.",
        });
        return new Response("ok");
      }
      if (r.treasurer_tg && r.treasurer_text) {
        await tg("sendMessage", { chat_id: r.treasurer_tg, parse_mode: "HTML", text: r.treasurer_text });
      }
      if (r.cancelled) {
        await tg("deleteMessage", { chat_id: msg.chat.id, message_id: msg.message_id });
      } else if (r.done) {
        await tg("editMessageText", { chat_id: msg.chat.id, message_id: msg.message_id, parse_mode: "HTML", text: r.final });
      } else if (r.changed && r.view) {
        await tg("editMessageText", {
          chat_id: msg.chat.id, message_id: msg.message_id, parse_mode: "HTML",
          text: reconcileText(r.view, cq.from.id), reply_markup: reconcileKeyboard(r.view),
        });
      }
      await tg("answerCallbackQuery", { callback_query_id: cq.id });
      return new Response("ok");
    }

    if (action === "no") {
      const { data: noRow } = await supa.rpc("tg_set_draft_status", { p_id: parts[1], p_status: "dismissed", p_card_message_id: msg?.message_id });
      // Заявку, которую открыли «Изменить», уже отмечали 👀 — снимаем, чтобы не казалось, что она ждёт проведения
      const nr = Array.isArray(noRow) ? noRow[0] : noRow;
      if (nr) await tg("setMessageReaction", { chat_id: nr.chat_id, message_id: nr.source_message_id, reaction: [] });
      // Карточка своё отработала — статус и так виден по реакции на исходном
      // сообщении (см. ветку ok ниже), а сама карточка после решения только
      // занимает место (замечание ВГ 16.09.2026). Бот админ во всех чатах —
      // удаление всегда доступно.
      await dropCard(msg);
    } else if (action === "rcpt") {
      // «Приход»: сообщение уходит в «Поступления» (761), проводит казначей на сайте.
      // Уже закрытая заявка ничего не вернёт — тогда карточку не трогаем.
      const { data } = await supa.rpc("tg_draft_to_receipt", { p_id: parts[1] });
      const row = Array.isArray(data) ? data[0] : data;
      if (row) {
        await tg("setMessageReaction", { chat_id: row.chat_id, message_id: row.source_message_id, reaction: [{ type: "emoji", emoji: "👀" }] });
        await dropCard(msg);
      }
    } else if (action === "ack") {
      // «Понял» под предупреждением «не нашёл сумму» — убираем его из чата
      await dropCard(msg);
    } else if (action === "sl") {
      // «Другая статья» после «Похоже на …» — весь список с пояснениями (925)
      const { data: st } = await supa.rpc("tg_patch_draft", { p_id: parts[1], p: {} });
      if (st?.ok) await renderCard(msg.chat.id, msg.message_id, parts[1], st, undefined, { fullList: true });
    } else if (action === "so") {
      // Выбрали «Прочее» — переспрашиваем (ВГ 19.12.2026)
      await tg("editMessageText", {
        chat_id: msg.chat.id, message_id: msg.message_id, parse_mode: "HTML",
        text: "📋 <b>Точно «Прочее»?</b>\n\n«Прочее» — только если ни одна статья не подошла: такие траты потом разбирают вручную. "
            + "Если всё-таки «Прочее» — в сообщении должно быть понятно, что купили.",
        reply_markup: { inline_keyboard: [
          [{ text: "✅ Да, «Прочее»", callback_data: `s:${parts[1]}:${parts[2]}` }],
          [{ text: "↩️ Выбрать другую", callback_data: `sl:${parts[2]}` }],
        ] },
      });
    } else if (action === "rc") {
      // «Принял» под тегом о получении денег: нажимает только казначей. Тег
      // убираем, на исходное сообщение ставим 👍 — видно, что учтено (ВГ 15.10.2026).
      const tre = await treasurer();
      const { data: who } = await supa.rpc("tg_resolve_user", {
        p_user: cq.from.id, p_username: cq.from.username ?? null,
      });
      const clicker = Array.isArray(who) ? who[0] : who;
      if (!tre?.vaishnava_id || clicker?.vaishnava_id !== tre.vaishnava_id) {
        await tg("answerCallbackQuery", {
          callback_query_id: cq.id, show_alert: true,
          text: "Простите, эту кнопку вы нажать не можете.",
        });
        return new Response("ok");
      }
      await tg("setMessageReaction", {
        chat_id: msg.chat.id, message_id: Number(parts[1]),
        reaction: [{ type: "emoji", emoji: "👍" }],
      });
      await dropCard(msg);
    } else if (action === "ok") {
      const { data } = await supa.rpc("tg_set_draft_status", { p_id: parts[1], p_status: "pending", p_card_message_id: msg?.message_id });
      const row = Array.isArray(data) ? data[0] : data;
      if (row) await tg("setMessageReaction", { chat_id: row.chat_id, message_id: row.source_message_id, reaction: [{ type: "emoji", emoji: "👀" }] });
      // Карточка не исчезает, а становится строкой «Записано» с кнопками «Изменить / Удалить» (807)
      const r = row ? await renderSaved(msg.chat.id, msg.message_id, parts[1]) : null;
      if (!r?.ok) await dropCard(msg);
    } else if (action === "de" || action === "dd" || action === "eb" || action === "ef" || action === "ddy") {
      // «✏️ Изменить» / «🗑 Удалить» под записанной заявкой (807)
      const draftId = action === "ef" ? parts[2] : parts[1];
      const { data: s } = await supa.rpc("tg_draft_summary", { p_id: draftId });
      const alert = (text: string) => tg("answerCallbackQuery", { callback_query_id: cq.id, show_alert: true, text });
      if (!s?.ok) { await dropCard(msg); await tg("answerCallbackQuery", { callback_query_id: cq.id }); return new Response("ok"); }
      if (!(await canAuthorEdit(s, cq))) {
        await alert("Исправить или удалить заявку может только её автор.");
        return new Response("ok");
      }
      if (s.status !== "pending") {
        await alert(s.status === "posted"
          ? "Заявка уже проведена — исправить её можно только через Ванамали Гопала. Напишите ему, что и на что поправить."
          : "Эта заявка уже закрыта.");
        await dropCard(msg);
        return new Response("ok");
      }
      const sym = s.currency ? CURRENCIES[s.currency] ?? s.currency : "";
      const sum = `${Number(s.amount).toLocaleString("ru-RU")}${sym ? " " + sym : ""}`;
      if (action === "eb") {
        await renderSaved(msg.chat.id, msg.message_id, draftId);
      } else if (action === "de") {
        // Только то, что выбиралось кнопками: сумму и описание правят в самом сообщении
        const btns: any[] = [{ text: "Расход или передача", callback_data: `ef:kind:${draftId}` }];
        if (s.kind === "transfer") btns.push({ text: "Кому", callback_data: `ef:target:${draftId}` });
        btns.push({ text: "Валюта", callback_data: `ef:currency:${draftId}` });
        if (s.kind === "expense" && s.has_categories) btns.push({ text: "Статья", callback_data: `ef:category:${draftId}` });
        if (s.source_account) btns.push({ text: "Откуда", callback_data: `ef:source:${draftId}` });
        const kb: any[][] = [];
        for (let i = 0; i < btns.length; i += 2) kb.push(btns.slice(i, i + 2));
        kb.push([{ text: "↩️ Назад", callback_data: `eb:${draftId}` }]);
        await tg("editMessageText", {
          chat_id: msg.chat.id, message_id: msg.message_id, parse_mode: "HTML",
          text: `✏️ <b>Что исправить в заявке ${sum}?</b>\n\n`
              + "❗ Сумму или описание — отредактируйте само ваше сообщение.\n"
              + "❗ Всё остальное — выберите кнопкой ниже.",
          reply_markup: { inline_keyboard: kb },
        });
      } else if (action === "ef") {
        const { data: r } = await supa.rpc("tg_author_reopen", { p_id: draftId, p_tg_user: cq.from.id, p_field: parts[1] });
        if (!r?.ok) { await alert("Не получилось открыть заявку для исправления."); return new Response("ok"); }
        // До «Записать» заявки нет во «Входящих» — 👀 снимаем, вернётся после «Записать»
        await tg("setMessageReaction", { chat_id: msg.chat.id, message_id: s.source_message_id, reaction: [] });
        const { data: st } = await supa.rpc("tg_patch_draft", { p_id: draftId, p: {} });
        if (st?.ok) await renderCard(msg.chat.id, msg.message_id, draftId, st);
      } else if (action === "dd") {
        await tg("editMessageText", {
          chat_id: msg.chat.id, message_id: msg.message_id, parse_mode: "HTML",
          text: `🗑 <b>Удалить заявку ${sum}?</b>\nВ учёт она не попадёт.`,
          reply_markup: { inline_keyboard: [[
            { text: "Да, удалить", callback_data: `ddy:${draftId}` },
            { text: "Нет", callback_data: `eb:${draftId}` },
          ]] },
        });
      } else if (action === "ddy") {
        const { data: r } = await supa.rpc("tg_author_dismiss", { p_id: draftId, p_tg_user: cq.from.id });
        if (!r?.ok) { await alert("Не получилось удалить — возможно, заявку уже провели."); return new Response("ok"); }
        await dropCard(msg);
      }
    } else if (action === "k" || action === "c" || action === "t" || action === "s" || action === "a" || action === "m") {
      const value = parts[1];
      const draftId = parts[2];
      const patch: Record<string, string> = {};
      if (action === "k") patch.kind = value;
      if (action === "c") patch.currency = value;
      if (action === "m") patch.amount = value;
      if (action === "t") {
        const { data: depts } = await supa.rpc("tg_list_departments", { p_exclude: null });
        const found = (depts ?? []).find((d: any) => d.id.startsWith(value));
        if (found) patch.target_department_id = found.id;
      }
      if (action === "s") {
        const { data: cats } = await supa.rpc("tg_list_expense_categories", { p_chat: msg.chat.id });
        const found = (cats ?? []).find((c: any) => c.id.startsWith(value));
        if (found) patch.category_id = found.id;
      }
      if (action === "a") {
        const { data: st0 } = await supa.rpc("tg_patch_draft", { p_id: draftId, p: {} });
        // тот же список, что показывали кнопками, — иначе выбранный счёт не найдётся
        const { data: accs } = await supa.rpc("tg_list_source_accounts", {
          p_currency: st0?.currency, p_cash: null, p_department: st0?.department_id ?? null });
        const found = (accs ?? []).find((a: any) => a.id.startsWith(value));
        if (found) patch.source_account_id = found.id;
      }
      const { data: st } = await supa.rpc("tg_patch_draft", { p_id: draftId, p: patch });
      if (st?.ok) await renderCard(msg.chat.id, msg.message_id, draftId, st);
    } else if (action === "eat") {
      // «Подробнее» / «Свернуть» под вкушающими: перерисовываем то же сообщение.
      // p — утренний «План на завтра» (шапка и сравнение с прошлым планом), s — ответ на /сколько
      // (сравнение тоже есть — просьба кухни 10.10).
      const detail = parts[1] === "1";
      const { data: txt } = parts[3] === "p"
        ? await supa.rpc("tg_kitchen_plan_text", { p_date: parts[2], p_detail: detail })
        : await supa.rpc("tg_eating_text", { p_date: parts[2], p_detail: detail, p_compare: true });
      if (txt) {
        await tg("editMessageText", {
          chat_id: msg.chat.id, message_id: msg.message_id, parse_mode: "HTML",
          text: txt,
          reply_markup: detailKeyboard("eat", !detail, parts[2], parts[3]),
        });
      }
    } else if (action === "arr") {
      // То же для ресепшена: plan — вечерний «План на завтра», in/out — /приезд и /выезд
      const detail = parts[1] === "1";
      const { data: txt } = parts[3] === "plan"
        ? await supa.rpc("tg_reception_plan_text", { p_day: parts[2], p_detail: detail })
        : await supa.rpc("tg_arrivals_text", { p_date: parts[2], p_direction: parts[3], p_detail: detail });
      if (txt) {
        await tg("editMessageText", {
          chat_id: msg.chat.id, message_id: msg.message_id, parse_mode: "HTML", text: txt,
          reply_markup: detailKeyboard("arr", !detail, parts[2], parts[3]),
        });
      }
    } else if (action === "pc") {
      // «Получил» под личным сообщением о зарплате (683): подтверждает только
      // сам получатель; сообщение заменяем отметкой без кнопки.
      const { data } = await supa.rpc("tg_payroll_confirm", { p_payment: parts[1], p_tg_user: cq.from.id });
      if (data?.ok) {
        await tg("editMessageText", {
          chat_id: msg.chat.id, message_id: msg.message_id, parse_mode: "HTML", text: data.text,
        });
      } else {
        await tg("answerCallbackQuery", {
          callback_query_id: cq.id, show_alert: true,
          text: data?.error === "reversed"
            ? "Эта выплата отменена — подтверждать нечего."
            : "Не получилось подтвердить. Напишите, пожалуйста, Ванамали Гопалу.",
        });
        return new Response("ok");
      }
    } else if (action === "hy" || action === "hn") {
      // Передача между держателями: подтвердить может только получатель —
      // по его Telegram-id, а не по имени в тексте. Карточка видна всем в чате,
      // но кнопка срабатывает только для адресата.
      const { data } = await supa.rpc("tg_handoff_confirm", {
        p_id: parts[1], p_tg_user: cq.from.id, p_accept: action === "hy",
      });
      if (data?.ok) {
        await dropCard(msg);
      } else if (data?.error === "not_recipient") {
        await tg("answerCallbackQuery", {
          callback_query_id: cq.id, show_alert: true,
          text: `Подтвердить может только ${data.recipient_name ?? "получатель"}.`,
        });
        return new Response("ok");
      }
    }
    await tg("answerCallbackQuery", { callback_query_id: cq.id });
    return new Response("ok");
  }

  const m = update.message ?? update.edited_message;
  const text: string | undefined = m?.text ?? m?.caption;
  // from нет у сообщений «от имени группы» и у автопересылок из канала —
  // автора там установить не выйдет, а без автора заявка бессмысленна.
  if (!m || !text || !m.from) return new Response("ok");
  replyThread = m.message_thread_id;

  // Правка сообщения, по которому заявка уже создана. Дубля не будет и так
  // (уникальный индекс по chat_id+source_message_id), но раньше бот просто
  // молчал — человек был уверен, что заявка обновилась. Правило ВГ: принятое
  // сообщение не правим и не удаляем, ошибку исправляет фин-администратор при
  // проведении, при необходимости минусует и вносит заново.
  if (update.edited_message && !update.message) {
    // Чат счетов ИП: правку разбирает свой обработчик (812) — там другая карточка и дата операции
    if (m.chat?.type !== "private" && await ipChatInfo(supa, m.chat.id)) {
      await ipHandleMessage({ supa, tg, esc, parseMoney, looksLikeList }, update, m, text);
      return new Response("ok");
    }
    const { data: prev } = await supa.rpc("tg_draft_for_message", {
      p_chat: m.chat.id, p_message_id: m.message_id,
    });
    const draft = Array.isArray(prev) ? prev[0] : prev;
    // Текст тот же — это не правка: Телеграм шлёт «исправленное» и на смену
    // реакции (бот ставит 👀 после «Записать»). Молчим (ВГ 15.10.2026).
    if (draft && draft.raw_text === text) return new Response("ok");
    // Пока заявку не провели, правка сообщения меняет сумму и описание (807, решение ВГ 19.11.2026).
    if (draft && (draft.status === "pending" || draft.status === "proposed")) {
      const sym = (c: string | null) => (c ? CURRENCIES[c] ?? c : "");
      const fmt = (n: number, c: string | null) => `${Number(n).toLocaleString("ru-RU")}${sym(c) ? " " + sym(c) : ""}`;
      const order = orderFields(text);
      const money = order ? { amount: orderAmount(order), raw: "" } : parseMoney(text);
      if (!money || money.amount == null || (!order && (looksLikeList(text) || !parsePurpose(text, money.raw)))) {
        await tg("sendMessage", {
          chat_id: m.chat.id, reply_to_message_id: m.message_id,
          text: `⚠️ Не понял исправление — заявка осталась прежней: ${fmt(draft.amount, draft.currency)}.\n`
              + "В сообщении должна быть одна сумма и на что потрачено, например: «Купил овощи 500 ₹».",
        });
        return new Response("ok");
      }
      // Заказ куратора записан на того, кто выполнил, а правит сообщение сам бот-куратор
      const { data: own } = order ? await supa.rpc("tg_draft_summary", { p_id: draft.id }) : { data: null };
      const { data: r } = await supa.rpc("tg_author_edit_text", {
        p_id: draft.id, p_tg_user: own?.tg_user_id ?? m.from.id, p_amount: money.amount,
        p_currency: parseCurrency(order ? order["сумма"] ?? "" : text),
        p_raw_text: text, p_purpose: text.trim().slice(0, 1000),
      });
      if (!r?.ok) return new Response("ok");
      const changed = Number(r.old_amount) !== Number(r.new_amount) || r.old_currency !== r.new_currency;
      await tg("sendMessage", {
        chat_id: m.chat.id, reply_to_message_id: m.message_id,
        text: changed
          ? `✏️ Обновил заявку: было ${fmt(r.old_amount, r.old_currency)} → стало ${fmt(r.new_amount, r.new_currency)}.`
          : "✏️ Обновил описание заявки.",
      });
      // Строку бота (или карточку, если заявка ещё не записана) перерисовываем с новой суммой
      const { data: s } = await supa.rpc("tg_draft_summary", { p_id: draft.id });
      if (s?.card_message_id) {
        if (s.status === "pending") {
          await renderSaved(m.chat.id, s.card_message_id, draft.id);
        } else if (s.status === "proposed") {
          if (draft.status === "pending") {
            // сменилась валюта у выдачи казначея — счёт выбрать заново, до «Записать» 👀 нет
            await tg("setMessageReaction", { chat_id: m.chat.id, message_id: m.message_id, reaction: [] });
          }
          const { data: st } = await supa.rpc("tg_patch_draft", { p_id: draft.id, p: {} });
          if (st?.ok) await renderCard(m.chat.id, s.card_message_id, draft.id, st);
        }
      }
      return new Response("ok");
    }
    if (draft) {
      await tg("sendMessage", {
        chat_id: m.chat.id, reply_to_message_id: m.message_id,
        text: "⚠️ Это сообщение я уже принял в работу — правка на заявку не влияет.\n"
            + "Если в сумме или в описании ошибка, напишите Ванамали Гопалу, что и на что поправить: "
            + "он исправит при проведении либо проведёт заново.",
      });
      return new Response("ok");
    }
    // заявки не было (например, дописали сумму к старому сообщению) —
    // обрабатываем правку как обычное сообщение
  }

  if (m.chat?.type !== "private") {
    // bot_status НЕ передаём: из обычного сообщения он неизвестен, а раньше
    // «member» затирал настоящий «administrator». Статус — только из my_chat_member.
    await supa.rpc("tg_note_chat", {
      p: { chat_id: m.chat.id, title: m.chat.title ?? null, chat_type: m.chat.type,
           bot_status: null, is_forum: m.chat.is_forum ?? false },
    });
  }

  // ---------- чат счетов ИП (800): свой режим, департаментских правил нет ----------
  if (m.chat?.type !== "private" && await ipChatInfo(supa, m.chat.id)) {
    await ipHandleMessage({ supa, tg, esc, parseMoney, looksLikeList }, update, m, text);
    return new Response("ok");
  }

  // ---------- /start <токен> — привязка ----------
  if (text.startsWith("/start")) {
    const parts = text.split(/\s+/);
    if (parts.length > 1 && parts[1]) {
      const { data } = await supa.rpc("tg_use_link_token", { p_token: parts[1], p_tg_user: m.from.id, p_username: m.from.username ?? null });
      if (data?.ok) {
        await tg("sendMessage", { chat_id: m.chat.id, text: `✅ Telegram привязан к профилю: ${data.name}. Теперь могу записывать расходы от вашего имени.` });
        // Пришёл по приглашению из ведомости — сразу присылаем выплаты, ждущие «Получил» (683)
        await supa.rpc("tg_payroll_send_pending", { p_tg_user: m.from.id });
      } else {
        const why = data?.error === "expired" ? "ссылка устарела" : data?.error === "used" ? "ссылка уже использована" : "ссылка неверная";
        await tg("sendMessage", { chat_id: m.chat.id, text: `⚠️ Не получилось привязать: ${why}. Откройте профиль на in.rupaseva.com и нажмите «Привязать Telegram» ещё раз.` });
      }
    } else {
      // Без токена — пробуем узнать по нику из профиля, чтобы не гонять
      // человека за ссылкой, если он и так уже прописан в системе.
      const { data: rows } = await supa.rpc("tg_resolve_user", {
        p_user: m.from.id, p_username: m.from.username ?? null,
      });
      const who = Array.isArray(rows) ? rows[0] : rows;
      await tg("sendMessage", {
        chat_id: m.chat.id,
        text: who
          ? `✅ Вы уже привязаны: ${who.person_name}. Пишите траты в чат своего департамента — я оформлю заявку.`
          : "Здравствуйте! Чтобы привязать Telegram, откройте свой профиль на in.rupaseva.com и нажмите «Привязать Telegram».",
      });
      // Привязан через чат, но в личку бот писать не мог, пока не было «Старт» —
      // присылаем выплаты, чьё сообщение с «Получил» не дошло (739)
      if (who) await supa.rpc("tg_payroll_send_pending", { p_tg_user: m.from.id });
    }
    return new Response("ok");
  }

  // ---------- /тема — привязать тему чата ----------
  // У темы в Telegram нет имени в API, только номер, и узнать его можно лишь
  // из сообщения, написанного прямо в ней. Поэтому привязка — командой.
  // \b здесь не годится: в JS граница слова считается по латинице, и после
  // кириллического «тема» она не срабатывает — команда молча не распознавалась.
  if (/^\/(тема|topic)(\s|$)/i.test(text)) {
    const arg = text.replace(/^\/\S+\s*/, "").trim().toLowerCase();
    const kind = /финанс|счёт|счет|деньг|трат/.test(arg) ? "finance"
               : /ресепшен|ресепшн|оповещ|информ|заезд/.test(arg) ? "notify"
               : /меню/.test(arg) ? "menu"
               : null;
    if (!kind) {
      await tg("sendMessage", {
        chat_id: m.chat.id, reply_to_message_id: m.message_id,
        text: "Напишите, какая это тема:\n/тема финансы — сюда пойдут траты и выдачи\n/тема ресепшен — сюда заезды, отъезды и долги\n/тема меню — сюда напоминания о незаполненном меню",
      });
      return new Response("ok");
    }
    const { data } = await supa.rpc("tg_set_topic", {
      p_chat: m.chat.id, p_thread: m.message_thread_id ?? null, p_kind: kind,
    });
    await tg("sendMessage", {
      chat_id: m.chat.id, reply_to_message_id: m.message_id, parse_mode: "HTML",
      text: data?.ok
        ? `✅ Запомнил: сюда буду писать ${kind === "finance" ? "про деньги" : kind === "menu" ? "о незаполненном меню" : "оповещения ресепшена"} для «${esc(data.department)}».`
        : `⚠️ ${esc(data?.error ?? "не получилось")}`,
    });
    return new Response("ok");
  }

  // ---------- /продолжить — вернуться к незавершённой заявке ----------
  // Вопрос ВГ: у заявки нет срока годности, но бот раньше просил прислать
  // трату заново, если не помнил, где карточка. Человек уже всё написал —
  // достаём заявку сами и присылаем свежую карточку.
  if (/^\/(продолжить|continue)(\s|$)/i.test(text)) {
    const { data: draftId } = await supa.rpc("tg_my_unfinished_draft", {
      p_chat: m.chat.id, p_tg_user: m.from.id,
    });
    if (!draftId) {
      await tg("sendMessage", {
        chat_id: m.chat.id, reply_to_message_id: m.message_id,
        text: "Незавершённых заявок за вами нет — всё в порядке.",
      });
      return new Response("ok");
    }
    const { data: st } = await supa.rpc("tg_patch_draft", { p_id: draftId, p: {} });
    if (st?.ok) await renderCard(m.chat.id, null, draftId, st, m.message_id);
    return new Response("ok");
  }

  // Разбор даты в команде: «завтра», «5.08», «5.08.2026», «2026-08-05».
  // Без аргумента — сегодня.
  const askedDate = (arg: string): string => {
    const today = new Date();
    const date = new Date(today);
    if (/послезавтра/.test(arg)) date.setDate(date.getDate() + 2);
    else if (/завтра/.test(arg)) date.setDate(date.getDate() + 1);
    else if (/вчера/.test(arg)) date.setDate(date.getDate() - 1);
    else if (arg) {
      const iso = arg.match(/(\d{4})-(\d{2})-(\d{2})/);
      const dot = arg.match(/(\d{1,2})[.\/](\d{1,2})(?:[.\/](\d{2,4}))?/);
      if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
      if (dot) {
        const y = dot[3] ? (dot[3].length === 2 ? 2000 + +dot[3] : +dot[3]) : today.getFullYear();
        date.setFullYear(y, +dot[2] - 1, +dot[1]);
      }
    }
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };

  // ---------- /сколько — питающиеся на дату (ТЗ, п. 6) ----------
  // Считает та же функция, что и меню на сайте, — расхождения быть не может.
  // Как в «Плане на завтра»: «Завтрак: 82 (10.10 — 66)» — число из плана, отправленного
  // на предыдущий день (просьба кухни 10.10); нет такого плана — скобок нет.
  if (/^\/(сколько|вкушающие|питание|eaters)(\s|$)/i.test(text)) {
    const iso = askedDate(text.replace(/^\/\S+\s*/, "").trim().toLowerCase());
    const { data: txt } = await supa.rpc("tg_eating_text", { p_date: iso, p_detail: false, p_compare: true });
    await tg("sendMessage", {
      chat_id: m.chat.id, reply_to_message_id: m.message_id, parse_mode: "HTML",
      text: txt ?? "На эту дату данных нет. Напишите «/сколько завтра» или «/сколько 5.08».",
      ...(txt ? { reply_markup: detailKeyboard("eat", true, iso, "s") } : {}),
    });
    return new Response("ok");
  }

  // ---------- /приезд и /выезд — списки ресепшена (ТЗ, п. 7) ----------
  if (/^\/(приезд|заезд|выезд|отъезд|arrivals|departures)(\s|$)/i.test(text)) {
    const dir = /выезд|отъезд|departures/i.test(text) ? "out" : "in";
    const iso = askedDate(text.replace(/^\/\S+\s*/, "").trim().toLowerCase());
    const { data: txt } = await supa.rpc("tg_arrivals_text", { p_date: iso, p_direction: dir, p_detail: false });
    await tg("sendMessage", {
      chat_id: m.chat.id, reply_to_message_id: m.message_id, parse_mode: "HTML",
      text: txt ?? "Не получилось собрать список.",
      // «: 0» — раскрывать нечего, кнопка не нужна
      ...(txt && !/: 0<\/b>$/.test(txt) ? { reply_markup: detailKeyboard("arr", true, iso, dir) } : {}),
    });
    return new Response("ok");
  }

  // ---------- /мои — выписка держателя (898). Пока только в чатах с «На руках» по людям (проба — Кафе) ----------
  if (/^\/(my|мои)(@\S+)?(\s|$)/i.test(text)) {
    const { data: pilot } = await supa.rpc("tg_chat_money_by_holder", { p_chat: m.chat.id });
    if (!pilot) {
      await tg("sendMessage", { chat_id: m.chat.id, reply_to_message_id: m.message_id,
        text: "Команда /мои пока работает только в чате Кафе." });
      return new Response("ok");
    }
    const { data: rows } = await supa.rpc("tg_resolve_user", { p_user: m.from.id, p_username: m.from.username ?? null });
    const who = Array.isArray(rows) ? rows[0] : rows;
    if (!who?.vaishnava_id) {
      await tg("sendMessage", { chat_id: m.chat.id, reply_to_message_id: m.message_id,
        text: "Не знаю, кто вы: Telegram не привязан к профилю. Откройте свой профиль на in.rupaseva.com и нажмите «Привязать Telegram»." });
      return new Response("ok");
    }
    await myStatement(m.chat.id, who.vaishnava_id, "s", undefined, m.message_id);
    return new Response("ok");
  }

  // ---------- /сводка — месяц по департаменту (900). Пока только в чатах с «На руках» по людям (Кафе) ----------
  if (/^\/(summary|сводка)(@\S+)?(\s|$)/i.test(text)) {
    const { data: pilot } = await supa.rpc("tg_chat_money_by_holder", { p_chat: m.chat.id });
    if (!pilot) {
      await tg("sendMessage", { chat_id: m.chat.id, reply_to_message_id: m.message_id,
        text: "Команда /сводка пока работает только в чате Кафе." });
      return new Response("ok");
    }
    await deptSummary(m.chat.id, 0, undefined, m.message_id);
    return new Response("ok");
  }

  // ---------- /balance — остаток департамента (запрос ВГ, 25.07.2026) ----------
  // Пишут по-русски, поэтому кроме латинской команды (её понимает меню
  // Telegram) принимаем «/баланс» и «/остаток».
  if (/^\/(balance|баланс|остаток)/i.test(text)) {
    const { data: rows } = await supa.rpc("tg_department_balance", { p_chat: m.chat.id });
    // У департамента счёт в каждой валюте — раньше брали только первый и
    // прятали остальные: у «Кафе» показывались 0 ₹ при 13 022 ₽ на руках (ВГ, 12.08).
    const счета = (Array.isArray(rows) ? rows : rows ? [rows] : [])
      .sort((a, b) =>
        (a.currency_code === "INR" ? -1 : b.currency_code === "INR" ? 1 : 0)
        || String(a.currency_code).localeCompare(String(b.currency_code)));
    const первый = счета[0];
    let текст: string;
    if (!первый) {
      текст = "Этот чат не привязан к департаменту, поэтому остаток показать не могу.";
    } else {
      // holders_line уже экранирован в SQL (tg_escape по каждому имени) — re-esc не нужен.
      текст = счета.length === 1
        ? `💰 <b>${esc(первый.department_name)}: ${esc(первый.formatted)}</b>`
          + (первый.holders_line ? `\n${первый.holders_line}` : "")
        : `💰 <b>${esc(первый.department_name)}</b>\n`
          + счета.map((s) => `• <b>${esc(s.formatted)}</b>` + (s.holders_line ? `\n${s.holders_line}` : "")).join("\n");
      if (первый.pending_drafts > 0) {
        текст += `\nЖдут проведения: ${первый.pending_drafts} — остаток изменится, когда их проведут.`;
      }
    }
    await tg("sendMessage", {
      chat_id: m.chat.id, reply_to_message_id: m.message_id, parse_mode: "HTML", text: текст,
    });
    return new Response("ok");
  }

  // ---------- суммы в чатах департаментов ----------
  const { data: chatRows } = await supa.rpc("tg_resolve_chat", { p_chat: m.chat.id });
  const chat = Array.isArray(chatRows) ? chatRows[0] : chatRows;
  if (!chat) return new Response("ok");

  // ---------- заказ от бота SRSK Curator: без вопросов, сразу во «Входящие» (ВГ 31.12.2026) ----------
  // Куратор пишет только оплаченное. Автор заявки — тот, кто «Выполнил»: он же может её
  // изменить или удалить кнопками. Работает и для пересланного человеком сообщения.
  const order = orderFields(text);
  if (order) {
    const { data: guard } = await supa.rpc("tg_finance_topic_check", {
      p_chat: m.chat.id, p_thread: m.message_thread_id ?? null,
    });
    const amount = orderAmount(order);
    const currency = parseCurrency(order["сумма"] ?? "");
    const who = ORDER_EXECUTORS.find(([re]) => re.test(order["выполнил"]))?.[1];
    const { data: links } = who
      ? await supa.from("tg_user_links").select("tg_user_id, vaishnavas!inner(spiritual_name)")
          .ilike("vaishnavas.spiritual_name", who)
      : { data: [] };
    const problem = guard?.allowed === false ? `это не тема «Счёт ${esc(guard.department ?? "департамента")}»`
      : !amount ? "не нашёл сумму в строке «Сумма»"
      : links?.length !== 1 ? `не узнал, кто выполнил: «${esc(order["выполнил"])}»`
      : null;
    if (problem) {
      await tg("sendMessage", {
        chat_id: m.chat.id, reply_to_message_id: m.message_id, parse_mode: "HTML",
        text: `⚠️ <b>Заказ не записан:</b> ${problem}.\nНапишите трату обычным сообщением в теме «Счёт».`,
        reply_markup: { inline_keyboard: [[{ text: "✅ Понял", callback_data: "ack" }]] },
      });
      await tg("setMessageReaction", {
        chat_id: m.chat.id, message_id: m.message_id, reaction: [{ type: "emoji", emoji: "🤔" }],
      });
      return new Response("ok");
    }
    // Сначала — другой департамент, потом свой: заказ для самого Завода — его расход
    const match = async (p_exclude: string | null) =>
      (await supa.rpc("tg_match_department", { p_text: order["отдел"], p_exclude })).data ?? null;
    // «Швейная мастерская» — не Мастерская: спросим кнопкой
    const target = /швейн/i.test(order["отдел"]) ? null : await match(chat.department_id) ?? await match(null);
    const kind = target === chat.department_id ? "expense" : "transfer";
    const { data: orderId } = await supa.rpc("tg_create_draft", {
      p: { chat_id: m.chat.id, source_message_id: m.message_id, tg_user_id: links![0].tg_user_id,
           kind, amount, currency, target_department_id: kind === "transfer" ? target : null,
           purpose: text.trim().slice(0, 1000), raw_text: text },
    });
    if (!orderId) return new Response("ok");
    const { data: g } = await supa.rpc("fin_guess_category", {
      p_text: order["заказ"], p_department: target ?? chat.department_id,
    });
    const { data: st } = await supa.rpc("tg_patch_draft", {
      p_id: orderId, p: { category_id: (g ?? []).find((x: any) => x.allowed)?.category_id ?? null },
    });
    if (!st?.ok) return new Response("ok");
    // Отдел или валюту не узнали — спросим только недостающее
    if (!st.complete) { await renderCard(m.chat.id, null, orderId, st, m.message_id); return new Response("ok"); }
    await supa.rpc("tg_set_draft_status", { p_id: orderId, p_status: "pending" });
    await tg("setMessageReaction", {
      chat_id: m.chat.id, message_id: m.message_id, reaction: [{ type: "emoji", emoji: "👀" }],
    });
    const saved = await renderSaved(m.chat.id, null, orderId, m.message_id);
    const cardId = saved?.result?.message_id;
    if (cardId) await supa.rpc("tg_set_card_message", { p_id: orderId, p_message_id: cardId });
    return new Response("ok");
  }

  const money = parseMoney(text);
  // Сообщение финансовой темы — для вкладки «Поступления» во «Входящих» (760).
  // Сбой записи не должен мешать заявкам, поэтому результат не проверяем.
  if (!m.from.is_bot) {
    await supa.rpc("tg_note_message", {
      p: { chat_id: m.chat.id, chat_title: m.chat.title ?? null, chat_type: m.chat.type,
           tg_user_id: m.from.id, username: m.from.username ?? null,
           full_name: [m.from.first_name, m.from.last_name].filter(Boolean).join(" "),
           message_id: m.message_id, topic_id: m.message_thread_id ?? null, text,
           received_at: new Date(m.date * 1000).toISOString(),
           amount: money?.amount ?? null, currency: parseCurrency(text),
           is_receipt: RECEIPT_WORDS.test(text) },
    });
  }
  if (!money) {
    // Похоже на трату, но суммы нет (забыли написать либо было только количество
    // вроде «300шт») — молчать нельзя: человек будет думать, что заявка принята
    // (решение ВГ 21.09.2026). Только в финансовой теме и только со словом-признаком
    // траты/выдачи, иначе бот отвечал бы на любую переписку. Предупреждение
    // убирается кнопкой «Понял», чтобы не копиться в чате.
    if (!m.from.is_bot && (EXPENSE_WORDS.test(text) || TRANSFER_WORDS.test(text)) && !RECEIPT_WORDS.test(text)) {
      const { data: guard } = await supa.rpc("tg_finance_topic_check", {
        p_chat: m.chat.id, p_thread: m.message_thread_id ?? null,
      });
      // hint = в форуме не назначена финансовая тема: это не «Счёт», не шумим
      if (guard && guard.allowed !== false && !guard.hint) {
        await tg("sendMessage", {
          chat_id: m.chat.id, reply_to_message_id: m.message_id, parse_mode: "HTML",
          text: "⚠️ <b>Не нашёл в сообщении сумму</b>, поэтому заявку не создал.\n"
              + "Напишите трату <b>новым сообщением</b> — с описанием и суммой, например: «Купил овощи 500 ₹». "
              + "Это сообщение править не нужно.\n"
              + "Количество (шт, кг, л), даты и время я за сумму не считаю.",
          reply_markup: { inline_keyboard: [[{ text: "✅ Понял", callback_data: "ack" }]] },
        });
        // Метка на самом сообщении переживёт удаление предупреждения: в чате видно,
        // что заявка НЕ создана. Не 👎 — он у нас значит «отклонено/отменено», а тут
        // ничего не принималось. Telegram даёт ботам только фиксированный набор реакций.
        await tg("setMessageReaction", {
          chat_id: m.chat.id, message_id: m.message_id,
          reaction: [{ type: "emoji", emoji: "🤔" }],
        });
      }
    }
    return new Response("ok");
  }

  // Правило ВГ (30.07.2026): одна трата — одно сообщение. Перечень сумм в одном
  // сообщении заявкой не становится вовсе: складывать за человека нельзя («5 кг
  // риса 340» — тоже два числа, а сумма одна), а брать последнюю неверно — так
  // «навоз 1400р, удобрения 580р, топливо 200р» уходило в учёт как 200.
  if (looksLikeList(text)) {
    // Уточнение ВГ 24.09.2026: предупреждение приходило на любой текст с числами, даже в общем
    // чате переписки (приветствие с «1000», «300»). Теперь — только в финансовой теме «Счёт»,
    // с кнопкой «Понял» и самоудалением через 5 минут; в остальных темах бот молчит.
    const { data: gl } = await supa.rpc("tg_finance_topic_check", {
      p_chat: m.chat.id, p_thread: m.message_thread_id ?? null,
    });
    if (gl && gl.allowed !== false && !gl.hint) {
      const sent = await tg("sendMessage", {
        chat_id: m.chat.id, reply_to_message_id: m.message_id,
        text: "⚠️ Вижу в сообщении несколько сумм — такую заявку я не завожу, чтобы"
            + " не записать не ту сумму.\nПришлите каждую трату отдельным сообщением:"
            + " «Навоз 1400 ₹», «Удобрения 580 ₹», «Топливо 200 ₹».",
        reply_markup: { inline_keyboard: [[{ text: "✅ Понял, перепишу", callback_data: "ack" }]] },
      });
      const warnId = sent?.result?.message_id;
      if (warnId) await supa.rpc("tg_schedule_delete", { p_chat: m.chat.id, p_message: warnId, p_delay_seconds: 300 });
      // 👎 на самом сообщении: заявка не принята — видно и после удаления подсказки (просьба ВГ 24.09.2026)
      await tg("setMessageReaction", {
        chat_id: m.chat.id, message_id: m.message_id,
        reaction: [{ type: "emoji", emoji: "👎" }],
      });
    }
    return new Response("ok");
  }

  // ---------- получение: не проводим, тегаем казначея ----------
  // Так пишет тот, КОМУ передали. Передачу заявляет сторона, которая выдала;
  // если реагировать на обе, одни и те же деньги попадут в учёт дважды.
  if (RECEIPT_WORDS.test(text)) {
    // Телеграм присылает сообщение заново как «исправленное», когда на него ставят
    // реакцию: казначей ставил 👍 — и бот тегал его повторно (ВГ 15.10.2026).
    // На само сообщение уже ответили — на правку молчим.
    if (update.edited_message && !update.message) return new Response("ok");
    const tre = await treasurer();
    const tag = tre?.username ? `@${tre.username}` : "Казначей";
    // Сообщение уже в «Поступлениях» (760): окно ведёт туда и исчезает само после
    // внесения вместе с 👍 (763). Где сообщения не сохраняются — прежняя кнопка.
    const { data: saved } = await supa.rpc("tg_receipt_saved", { p_chat: m.chat.id, p_message: m.message_id });
    const sent = await tg("sendMessage", {
      chat_id: m.chat.id, reply_to_message_id: m.message_id,
      text: saved
        ? `${tag} — здесь про получение денег. Записал в «Поступления», внесите, пожалуйста.`
        : `${tag} — здесь про получение денег. Заявку не создаю: передачу записывает тот, кто выдал. Проверьте, пожалуйста.`,
      reply_markup: { inline_keyboard: [[saved
        ? { text: "📥 Внести", url: "https://in.rupaseva.com/finance/inbox.html?tab=receipts" }
        : { text: "✅ Принял", callback_data: `rc:${m.message_id}` }]] },
    });
    if (saved && sent?.result?.message_id) {
      await supa.rpc("tg_receipt_set_tag", { p_chat: m.chat.id, p_message: m.message_id, p_tag: sent.result.message_id });
    }
    return new Response("ok");
  }

  // Узнаём автора: по явной привязке, а если её нет — по нику из профиля
  // (тогда привязка создаётся сама, и человек об этом узнаёт один раз).
  const { data: userRows } = await supa.rpc("tg_resolve_user", {
    p_user: m.from.id, p_username: m.from.username ?? null,
  });
  const user = Array.isArray(userRows) ? userRows[0] : userRows;
  if (!user) {
    const uname = m.from.username ? `@${m.from.username}` : null;
    await tg("sendMessage", {
      chat_id: m.chat.id, reply_to_message_id: m.message_id, parse_mode: "HTML",
      text: uname
        ? `Не нахожу вас в системе: в профилях нет ника <b>${esc(uname)}</b> (или он указан у двоих).\nОткройте свой профиль на in.rupaseva.com → впишите ${esc(uname)} в поле Telegram либо нажмите «Привязать Telegram».`
        : "У вашего Telegram нет ника, поэтому не могу вас узнать. Откройте свой профиль на in.rupaseva.com и нажмите «Привязать Telegram».",
    });
    return new Response("ok");
  }
  if (user.auto_linked) {
    await tg("sendMessage", {
      chat_id: m.chat.id, reply_to_message_id: m.message_id,
      text: `👋 Узнал вас по нику из профиля: ${user.person_name}. Записываю расходы от вашего имени.`,
    });
  }

  const tre = await treasurer();
  const isTreasurer = !!tre && user.vaishnava_id === tre.vaishnava_id;
  const currency = parseCurrency(text);

  // ---------- передача внутри департамента, между держателями (правило ВГ, 22.09.2026) ----------
  // «Передал Жене 500» в чате департамента — это НЕ передача другому
  // департаменту (та ищется через tg_match_department), а перекладывание уже
  // выданных денег между двумя держателями ОДНОГО департамента. Отличаем по
  // тому, совпадает ли названное имя с зарегистрированным держателем именно
  // этого департамента. Казначея не проверяем: у него «выдал» значит настоящую
  // выдачу с реального счёта, это другой сценарий.
  // Проводится сразу по подтверждению получателя, без фин-админа: общий
  // остаток департамента не меняется, риска для денег нет (решение ВГ).
  if (TRANSFER_WORDS.test(text) && !isTreasurer) {
    const { data: holderId } = await supa.rpc("tg_match_department_holder", {
      p_department: chat.department_id, p_text: text, p_exclude: user.vaishnava_id,
    });
    if (holderId) {
      const { data: h } = await supa.rpc("tg_create_handoff", {
        p: { chat_id: m.chat.id, source_message_id: m.message_id, tg_user_id: m.from.id,
             amount: money.amount, currency, raw_text: text, recipient_vaishnava_id: holderId },
      });
      if (h?.ok) {
        const sym = h.currency ? (CURRENCIES[h.currency] ?? h.currency) : "";
        const sent = await tg("sendMessage", {
          chat_id: m.chat.id, reply_to_message_id: m.message_id, parse_mode: "HTML",
          text: `🤝 <b>Передача внутри «${esc(h.department_name)}»: ${money.amount}${sym ? " " + sym : ""}</b>\n`
              + `От: ${esc(h.sender_name)}\n`
              + `${esc(h.recipient_name)}, подтвердите получение`,
          reply_markup: { inline_keyboard: [[
            { text: "✅ Получил(а)", callback_data: `hy:${h.id}` },
            { text: "✖️ Не получал(а)", callback_data: `hn:${h.id}` },
          ]] },
        });
        const cardId = sent?.result?.message_id;
        if (cardId) await supa.rpc("tg_set_handoff_card", { p_id: h.id, p_message_id: cardId });
        return new Response("ok");
      }
      // валюта неоднозначна / не держатель / уже обработано — тихо продолжаем обычной веткой ниже
    }
  }

  // Вид определяем по словам; если слов нет — спросим (решение ВГ)
  let kind: string | null = null;
  let targetDept: string | null = null;
  if (TRANSFER_WORDS.test(text)) {
    kind = "transfer";
    // Департамент-получателя ищем по названию или по имени ответственного.
    // Департаменты передают ДРУГИМ, поэтому свой исключаем; у казначея это
    // приход department'у, в чьём чате он пишет, — значит не исключаем ничего
    // и при отсутствии явного упоминания берём департамент чата.
    const p_exclude = isTreasurer ? null : chat.department_id;
    const { data: tgt } = await supa.rpc("tg_match_department", { p_text: text, p_exclude });
    targetDept = tgt ?? null;
    if (!targetDept && isTreasurer) {
      // Подставляем департамент чата, только если получатель вообще не назван.
      // Названо, но неоднозначно («выдал Олегу» — у него два департамента) —
      // спрашиваем каждый раз, иначе деньги молча ушли бы не туда.
      const { data: hits } = await supa.rpc("tg_department_hits", { p_text: text, p_exclude });
      if (!hits) targetDept = chat.department_id;
    }
  } else if (EXPENSE_WORDS.test(text)) {
    kind = "expense";
  }
  // Голое число без слова-признака траты/передачи и без названной валюты —
  // скорее не отчёт о деньгах, а дата, количество или обсуждение. Раньше на
  // такое всё равно реагировали (например, ругались «не та тема»), и это
  // цепляло сообщения вроде «Зп ... 12000 Проверить» в общем чате.
  // Решение ВГ 16.09.2026: без обоих сигналов — молчим совсем.
  // Уточнение ВГ 24.09.2026 («Зеленым на корм рыбам 1500» молча игнорировалось):
  // в финансовой теме «Счёт» весомое число почти всегда про деньги — не молчим, а
  // спрашиваем карточкой «Расход / Передача / Не про деньги». Порога по сумме нет
  // («купили за 20 рупий» тоже нельзя терять); молчание — только в остальных
  // чатах и темах. Даты, время и количества («2 кг») суммой и раньше не считаются.
  if (!kind && !currency) {
    const { data: g } = await supa.rpc("tg_finance_topic_check", {
      p_chat: m.chat.id, p_thread: m.message_thread_id ?? null,
    });
    const inFinanceTopic = !!g && g.allowed !== false && !g.hint;
    if (!inFinanceTopic) return new Response("ok");
    // название департамента в тексте — заранее подставляем получателя, если выберут «Передача»
    const { data: tgt } = await supa.rpc("tg_match_department", { p_text: text, p_exclude: chat.department_id });
    targetDept = tgt ?? null;
  }

  // Нет описания — заявку не заводим вовсе. Валюту, счёт и статью можно
  // доспросить кнопками, а «на что» знает только автор: доспрашивать текстом
  // долго, и висящие полузаявки хуже, чем просьба переписать сообщение.
  // Описание — ровно то, что написал человек, без вырезания суммы и валюты
  // (просьба ВГ 20.09.2026): иначе проведённую операцию не с чем сверить.
  // parsePurpose остаётся только проверкой «в сообщении есть слова, а не одни цифры».
  if (!parsePurpose(text, money.raw)) {
    await tg("sendMessage", {
      chat_id: m.chat.id, reply_to_message_id: m.message_id,
      text: "⚠️ Не могу принять заявку: не написано, на что потрачено.\n"
          + "Напишите сумму вместе с описанием одним сообщением — например: «Купил овощи 500 ₹».",
    });
    return new Response("ok");
  }
  const purpose = text.trim().slice(0, 1000);

  // ---------- финансы принимаются только из финансовой темы (ТЗ, п. 4–5) ----------
  // Иначе трата, написанная в «Информации», молча уехала бы в учёт, а найти её
  // потом было бы нечем.
  const { data: guard } = await supa.rpc("tg_finance_topic_check", {
    p_chat: m.chat.id, p_thread: m.message_thread_id ?? null,
  });
  if (guard && guard.allowed === false) {
    const sent = await tg("sendMessage", {
      chat_id: m.chat.id, reply_to_message_id: m.message_id, parse_mode: "HTML",
      text: "⚠️ Это не финансовая тема, поэтому трату я не записал.\n"
          + `Напишите её в теме «Счёт ${esc(guard.department ?? "департамента")}» — оттуда она попадёт в учёт.`,
    });
    // Предупреждение не по адресу — не должно висеть в общем чате вечно,
    // самоудаляется через минуту (просьба ВГ 16.09.2026).
    const warnId = sent?.result?.message_id;
    if (warnId) await supa.rpc("tg_schedule_delete", { p_chat: m.chat.id, p_message: warnId, p_delay_seconds: 60 });
    return new Response("ok");
  }

  const { data: draftId } = await supa.rpc("tg_create_draft", {
    p: { chat_id: m.chat.id, source_message_id: m.message_id, tg_user_id: m.from.id,
         kind, amount: money.amount, currency,
         target_department_id: targetDept, purpose, raw_text: text },
  });
  if (!draftId) return new Response("ok");

  const { data: st } = await supa.rpc("tg_patch_draft", { p_id: draftId, p: {} });
  if (st?.ok) await renderCard(m.chat.id, null, draftId, st, m.message_id);
  return new Response("ok");
});
