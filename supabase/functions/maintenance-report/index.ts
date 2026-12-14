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

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "unauthorized" }, 401);
  const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: "unauthorized" }, 401);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const can = async (code: string) =>
    (await admin.rpc("has_permission", { user_uuid: user.id, perm_code: code })).data === true;
  if (!(await can("fin_admin")) && !(await can("fin_observer"))) return json({ error: "forbidden" }, 403);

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
  const tasks = (data.tasks || []).filter((t: { kind?: string }) => t.kind === "maintenance");
  return json({ generatedAt: data.generatedAt, from, to, countingSince: COUNTING_SINCE, rates: data.rates, tasks });
});
