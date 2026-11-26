-- Número físico do tanque no lançamento de drenagem (01–12)

ALTER TABLE public.diesel_drainage_reports
  ADD COLUMN IF NOT EXISTS tank_number integer;

ALTER TABLE public.diesel_drainage_reports
  DROP CONSTRAINT IF EXISTS diesel_drainage_reports_tank_number_check;

ALTER TABLE public.diesel_drainage_reports
  ADD CONSTRAINT diesel_drainage_reports_tank_number_check
  CHECK (tank_number IS NULL OR (tank_number >= 1 AND tank_number <= 12));

COMMENT ON COLUMN public.diesel_drainage_reports.tank_number IS
  'Número físico do tanque no posto (1–12). Nulo em lançamentos anteriores à feature.';
