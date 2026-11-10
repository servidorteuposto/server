-- Checkbox: compressor em manutenção (pausa aviso_compressor semanal por número de série)

ALTER TABLE public.compressor_inspections
  ADD COLUMN IF NOT EXISTS under_maintenance boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.compressor_inspections.under_maintenance IS
  'Se true, pausa o lembrete semanal WhatsApp (aviso_compressor) deste número de série até nova inspeção sem manutenção.';
