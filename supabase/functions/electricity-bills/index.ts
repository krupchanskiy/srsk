// ==================== electricity-bills ====================
// Счета за свет из системы Дины Харидаса (vedakala.ru) → fin_electricity_bills. Раз в сутки по pg_cron (987).
// Пени остаются на Стройке: в API их отдельно нет, они сидят внутри amount — берём «Current LPSC» из самого PDF.
// Не прочиталось или не сошлось — счёт НЕ записываем, а пишем причину: её видно на странице «Поддержание ШРСК».
// Ключ API — секрет VEDAKALA_API_KEY (тот же, что у maintenance-report).
// Вызов — только из базы (pg_net), заголовок x-upkeep-key = секрет upkeep_secret. Тело {"dry": true} — только показать.
// Deploy: supabase functions deploy electricity-bills --project-ref mymrijdfqeevoaocbzfy --no-verify-jwt
import { createClient } from "jsr:@supabase/supabase-js@2";
import { extractText, getDocumentProxy } from "npm:unpdf@1.4.0";

const API = "https://vedakala.ru/api/ext/v1/electricity";
const SINCE = "2026-08";   // учёт света — с августа 2026
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const num = (s?: string) => s == null ? null : Number(s.replace(/,/g, ""));
const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

type Bill = {
  source: string; amount: number; units: number | null; billNo: string | null; uploadedAt: string;
  periodFrom: string | null; periodTo: string | null; fileUrl: string; fileMime: string;
};

// из текста счёта DVVNL: сумма за месяц, пени в ней, месяц начала периода
async function readPdf(url: string) {
  if (new URL(url).origin !== "https://vedakala.ru") throw new Error("чужой адрес файла");
  const r = await fetch(url);
  if (!r.ok) throw new Error(`файл не открылся (${r.status})`);
  const pdf = await getDocumentProxy(new Uint8Array(await r.arrayBuffer()));
  const t = (await extractText(pdf, { mergePages: true })).text.replace(/\s+/g, " ");
  const penalty = num(/Current LPSC\s+(-?[\d,]+\.\d+)/.exec(t)?.[1]);
  const total = num(/Current Bill Amount\s+(-?[\d,]+\.\d+)/.exec(t)?.[1]);
  const p = /Bill Duration\s*\d*\s*:\s*\d{2}-([A-Z]{3})-(\d{4})/.exec(t);
  const month = p ? `${p[2]}-${String(MON.indexOf(p[1]) + 1).padStart(2, "0")}` : null;
  if (penalty == null || total == null || !month) throw new Error("пени или сумма в файле не прочитались");
  return { penalty, total, month };
}

Deno.serve(async (req) => {
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const cronKey = req.headers.get("x-upkeep-key");
  const { data: secret } = await admin.rpc("fin_private_upkeep_secret");
  if (!cronKey || !secret || cronKey !== secret) return json({ error: "forbidden" }, 403);

  const key = Deno.env.get("VEDAKALA_API_KEY");
  if (!key) return json({ error: "no_key" }, 500);
  let dry = false;
  try { dry = (await req.json())?.dry === true; } catch { /* пустое тело */ }

  let data: { months?: { month: string; bills?: Bill[] }[] };
  try {
    const r = await fetch(`${API}?from=${SINCE}`, { headers: { "X-API-Key": key, "Accept": "application/json" } });
    if (!r.ok) return json({ error: "upstream", status: r.status }, 502);
    data = await r.json();
  } catch (e) {
    return json({ error: "upstream_unreachable", detail: String(e) }, 502);
  }
  if (!Array.isArray(data.months)) return json({ error: "upstream_format" }, 502);

  const bills: Record<string, unknown>[] = [];
  const problems: { month: string; text: string }[] = [];
  for (const m of data.months) {
    const all = m.bills || [];
    // дизель в деление не входит, пока ВГ не решил, как его делить
    const diesel = all.filter((b) => b.source === "diesel").reduce((s, b) => s + Number(b.amount), 0);
    if (diesel) problems.push({ month: m.month, text: `пришёл дизель на ${diesel} ₹ — в расчёт не входит` });

    // один и тот же счёт бывает загружен дважды — берём последнюю загрузку
    const byNo = new Map<string, Bill>();
    for (const b of all.filter((b) => b.source === "grid").sort((a, b) => a.uploadedAt < b.uploadedAt ? -1 : 1)) {
      byNo.set((b.billNo || b.fileUrl).replace(/\W/g, ""), b);
    }
    if (!byNo.size) continue;
    if (byNo.size > 1) {
      problems.push({ month: m.month, text: `разных счетов за месяц: ${byNo.size} — не знаю, какой верный` });
      continue;
    }
    const b = [...byNo.values()][0];
    try {
      if (b.fileMime !== "application/pdf") throw new Error("вместо PDF фото — пени не видны");
      const f = await readPdf(b.fileUrl);
      if (Math.abs(f.total - Number(b.amount)) > 0.01) throw new Error(`в файле ${f.total} ₹, в системе ${b.amount} ₹`);
      if (f.month !== m.month) throw new Error(`в файле период ${f.month}`);
      if (!b.periodFrom || !b.periodTo) throw new Error("нет периода счёта");
      bills.push({
        month: `${m.month}-01`, period_from: b.periodFrom, period_to: b.periodTo,
        amount: Math.round((f.total - f.penalty) * 100) / 100, penalty: f.penalty,
        kvah: b.units, bill_no: b.billNo, file_url: b.fileUrl,
      });
    } catch (e) {
      problems.push({ month: m.month, text: `счёт не загружен: ${e instanceof Error ? e.message : e}` });
    }
  }
  if (dry) return json({ dry, bills, problems });

  const { data: res, error } = await admin.rpc("fin_electricity_bills_store", { p_bills: bills, p_problems: problems });
  if (error) { console.error("fin_electricity_bills_store", error.message); return json({ error: error.message }, 500); }
  return json(res);
});
