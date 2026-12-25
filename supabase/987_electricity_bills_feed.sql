-- 987: счета за свет приходят сами из системы Дины Харидаса (edge-функция electricity-bills, раз в сутки).
-- amount — без пени (пени на Стройке); запись счёта → триггер 935 → доля ШРСК и долг Стройке.
ALTER TABLE fin_electricity_bills ADD COLUMN IF NOT EXISTS file_url text;

-- последняя проверка и что не загрузилось (одна строка) — для страницы «Поддержание ШРСК»
CREATE TABLE IF NOT EXISTS fin_electricity_feed (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  synced_at timestamptz NOT NULL DEFAULT now(),
  problems jsonb NOT NULL DEFAULT '[]'::jsonb
);
ALTER TABLE fin_electricity_feed ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fin_electricity_feed_read ON fin_electricity_feed;
CREATE POLICY fin_electricity_feed_read ON fin_electricity_feed FOR SELECT TO authenticated
  USING (public.is_superuser(auth.uid()));

CREATE OR REPLACE FUNCTION public.fin_electricity_bills_store(p_bills jsonb, p_problems jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $$
DECLARE
  v_changed jsonb;
  v_problems jsonb := coalesce(p_problems, '[]'::jsonb);
BEGIN
  WITH x AS (
    SELECT * FROM jsonb_to_recordset(coalesce(p_bills, '[]'::jsonb))
      AS t(month date, period_from date, period_to date, amount numeric, penalty numeric, kvah numeric, bill_no text, file_url text)
    WHERE t.month >= fin_private_upkeep_cfg('electricity_since')::date
  ), up AS (
    INSERT INTO fin_electricity_bills AS b (month, period_from, period_to, amount, penalty, kvah, bill_no, file_url, source)
    SELECT x.month, x.period_from, x.period_to, x.amount, x.penalty, x.kvah, x.bill_no, x.file_url, 'dina' FROM x
    ON CONFLICT (month) DO UPDATE SET
      period_from = excluded.period_from, period_to = excluded.period_to, amount = excluded.amount,
      penalty = excluded.penalty, kvah = excluded.kvah, bill_no = excluded.bill_no,
      file_url = excluded.file_url, source = 'dina', updated_at = now()
    WHERE (b.period_from, b.period_to, b.amount, b.penalty, b.kvah, b.bill_no, b.file_url, b.source)
          IS DISTINCT FROM
          (excluded.period_from, excluded.period_to, excluded.amount, excluded.penalty, excluded.kvah, excluded.bill_no, excluded.file_url, 'dina')
    RETURNING b.month
  )
  SELECT coalesce(jsonb_agg(up.month ORDER BY up.month), '[]'::jsonb) INTO v_changed FROM up;

  -- счёт убрали в системе Дины Харидаса: у нас остаётся, но об этом видно
  SELECT v_problems || coalesce(jsonb_agg(jsonb_build_object('month', to_char(b.month, 'YYYY-MM'),
           'text', 'счёта больше нет в системе Дины Харидаса, у нас остался прежний')), '[]'::jsonb)
    INTO v_problems
    FROM fin_electricity_bills b
   WHERE b.source = 'dina'
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_bills, '[]'::jsonb)) y WHERE (y->>'month')::date = b.month)
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_problems, '[]'::jsonb)) y WHERE y->>'month' = to_char(b.month, 'YYYY-MM'));

  INSERT INTO fin_electricity_feed (id, synced_at, problems) VALUES (1, now(), v_problems)
  ON CONFLICT (id) DO UPDATE SET synced_at = excluded.synced_at, problems = excluded.problems;
  RETURN jsonb_build_object('changed', v_changed, 'problems', v_problems);
END;
$$;
REVOKE ALL ON FUNCTION public.fin_electricity_bills_store(jsonb, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fin_electricity_bills_store(jsonb, jsonb) TO service_role;

-- каждую ночь (02:40 по Индии), до пересчёта upkeep-sync
SELECT cron.schedule('upkeep-bills-fetch', '10 21 * * *', $cron$
  SELECT net.http_post(
    url := 'https://mymrijdfqeevoaocbzfy.supabase.co/functions/v1/electricity-bills',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-upkeep-key', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'upkeep_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
$cron$);
