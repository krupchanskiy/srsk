// ==================== fin-cleanup ====================
// Фоновая чистка непривязанных файлов finance-files старше 24ч
// (ТЗ 4.13 / Guide 13.2) и файлов анкет «Визы», которые загрузили,
// но анкету за 2 дня не отправили (миграция 965). Вызывается pg_cron'ом (миграция 199)
// с заголовком x-cleanup-key; секрет живёт только в vault —
// функция сверяет его через RPC fin_private_cleanup_secret.
// Deploy: mcp deploy_edge_function / supabase functions deploy
//         fin-cleanup --project-ref mymrijdfqeevoaocbzfy --no-verify-jwt
import { createClient } from "jsr:@supabase/supabase-js@2";

Deno.serve(async (req) => {
  const supa = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  // авторизация: заголовок против секрета в vault
  const { data: secret, error: secErr } = await supa.rpc("fin_private_cleanup_secret");
  if (secErr || !secret || req.headers.get("x-cleanup-key") !== secret) {
    return new Response(JSON.stringify({ ok: false, error: "forbidden" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }

  // Хранилища по очереди: сбой в одном не мешает другому
  const result: Record<string, unknown> = {};
  let ok = true;
  for (const [bucket, rpc] of [
    ["finance-files", "fin_private_unbound_files"],
    ["visa-files", "visa_private_unbound_files"],
  ]) {
    const { data: files, error } = await supa.rpc(rpc);
    let failed = error?.message, removed = 0;
    const names = (files ?? []).map((f: { name: string }) => f.name);
    for (let i = 0; i < names.length && !failed; i += 100) {
      const batch = names.slice(i, i + 100);
      const { error: delErr } = await supa.storage.from(bucket).remove(batch);
      if (delErr) failed = delErr.message;
      else removed += batch.length;
    }
    if (failed) ok = false;
    result[bucket] = { candidates: names.length, removed, ...(failed ? { error: failed } : {}) };
  }

  return new Response(JSON.stringify({ ok, ...result }), {
    status: ok ? 200 : 500,
    headers: { "Content-Type": "application/json" },
  });
});
