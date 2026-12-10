-- Backup confiável do cron de avisos (GitHub Actions atrasa/omite horas).
-- Dispara operational-reminders a cada 15 min em dias úteis via pg_net.
-- Requer secret no Vault: operational_cron_secret (= OPERATIONAL_CRON_SECRET).

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

CREATE OR REPLACE FUNCTION public.invoke_operational_reminders()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, vault
AS $$
DECLARE
  secret text;
  request_id bigint;
BEGIN
  SELECT decrypted_secret
    INTO secret
  FROM vault.decrypted_secrets
  WHERE name = 'operational_cron_secret'
  LIMIT 1;

  IF secret IS NULL OR length(trim(secret)) = 0 THEN
    RAISE NOTICE 'invoke_operational_reminders: vault secret operational_cron_secret ausente';
    RETURN NULL;
  END IF;

  SELECT net.http_post(
    url := 'https://jilzklxnejztpphbryti.supabase.co/functions/v1/operational-reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-operational-cron-secret', secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 240000
  )
  INTO request_id;

  RETURN request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.invoke_operational_reminders() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.invoke_operational_reminders() TO postgres;

DO $$
BEGIN
  PERFORM cron.unschedule(jobid)
  FROM cron.job
  WHERE jobname = 'operational-reminders-flush';
EXCEPTION
  WHEN undefined_table THEN
    NULL;
  WHEN undefined_function THEN
    NULL;
END $$;

SELECT cron.schedule(
  'operational-reminders-flush',
  '*/15 10-21 * * 1-5',
  $$SELECT public.invoke_operational_reminders();$$
);
