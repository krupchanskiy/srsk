// ==================== maintenance-report ====================
// «Поддержание»: отчёт задач мастеров стройки (Дина Харидас, vedakala.ru) — только kind = maintenance.
// Ключ API — только в секрете VEDAKALA_API_KEY (репозиторий открытый, в код сайта не класть).
// Видят финансисты: fin_admin или fin_observer (суперпользователи — всегда, has_permission).
// Deploy: supabase functions deploy maintenance-report --project-ref mymrijdfqeevoaocbzfy --no-verify-jwt
import { createClient } from "jsr:@supabase/supabase-js@2";

const API = "https://vedakala.ru/api/ext/v1/tasks/report";
// система Дины считает только с запуска (ВГ 05.12)
const COUNTING_SINCE = "2026-11-27";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const isDate = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // ночной вызов из pg_cron (935): заголовок x-upkeep-key = секрет upkeep_secret
  const cronKey = req.headers.get("x-upkeep-key");
  if (cronKey) {
    const { data: secret } = await admin.rpc("fin_private_upkeep_secret");
    if (!secret || cronKey !== secret) return json({ error: "forbidden" }, 403);
  } else {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "unauthorized" }, 401);
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "unauthorized" }, 401);
    const can = async (code: string) =>
      (await admin.rpc("has_permission", { user_uuid: user.id, perm_code: code })).data === true;
    if (!(await can("fin_admin")) && !(await can("fin_observer"))) return json({ error: "forbidden" }, 403);
  }

  const key = Deno.env.get("VEDAKALA_API_KEY");
  if (!key) return json({ error: "no_key" }, 500);

  let body: { from?: string; to?: string } = {};
  try { body = await req.json(); } catch { /* пустое тело — весь период */ }
  const from = isDate(body.from) && body.from! > COUNTING_SINCE ? body.from! : COUNTING_SINCE;
  const to = isDate(body.to) ? body.to! : new Date().toISOString().slice(0, 10);

  const url = `${API}?from=${from}&to=${to}&kind=maintenance`;
  let r: Response;
  try {
    r = await fetch(url, { headers: { "X-API-Key": key, "Accept": "application/json" } });
  } catch (e) {
    return json({ error: "upstream_unreachable", detail: String(e) }, 502);
  }
  if (!r.ok) return json({ error: "upstream", status: r.status }, 502);
  const data = await r.json();

  // на всякий случай — только maintenance, даже если фильтр на той стороне не сработал
  // deno-lint-ignore no-explicit-any
  const tasks = (data.tasks || []).filter((t: any) => t.kind === "maintenance");

  // «Поддержание ШРСК» (935): копия по дням в базу — из неё ставка обслуживания и ежемесячный долг Стройке.
  // Только при выгрузке всего периода: задача может попасть в день вне запрошенного окна.
  let stored = false;
  if (from === COUNTING_SINCE) {
    const istDay = (ts?: string) => ts ? new Date(ts).toLocaleDateString("sv-SE", { timeZone: "Asia/Kolkata" }) : null;
    const days = new Map<string, { day: string; labor: number; mat: number; tasks: number }>();
    for (const x of tasks) {
      if (x.area === "FACTORY") continue;   // Завод — долг Завода, не ШРСК
      const day = istDay(x.doneAt || x.verifiedAt || x.startedAt || x.createdAt);
      if (!day || day < COUNTING_SINCE || day > to) continue;
      const d = days.get(day) || { day, labor: 0, mat: 0, tasks: 0 };
      d.labor += Number(x.bill?.avg) || 0;
      d.mat += Number(x.expensesTotal) || 0;
      d.tasks += 1;
      days.set(day, d);
    }
    const { error } = await admin.rpc("fin_upkeep_service_store", { p_from: COUNTING_SINCE, p_to: to, p_days: [...days.values()] });
    stored = !error;
    if (error) console.error("fin_upkeep_service_store", error.message);
  }

  return json({ generatedAt: data.generatedAt, from, to, countingSince: COUNTING_SINCE, rates: data.rates, tasks, stored });
});
