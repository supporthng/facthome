-- =====================================================================
-- 0224 · Recursos humanos (3): regalía pascual (salario de Navidad, art. 219 del Código de Trabajo).
--   · nominas.tipo: ORDINARIA (quincena o mes) o REGALIA (una por año; desde el 1 de enero hasta el 31 de diciembre).
--     La regalía no paga TSS ni ISR (art. 222), no lleva descuentos y hace su asiento como una nómina.
-- =====================================================================
ALTER TABLE nominas ADD COLUMN IF NOT EXISTS tipo VARCHAR(9) NOT NULL DEFAULT 'ORDINARIA' CHECK (tipo IN ('ORDINARIA','REGALIA'));
ALTER TABLE nomina_lineas ADD COLUMN IF NOT EXISTS base_regalia NUMERIC(14,2);   -- salario ordinario del año (pagado + estimado)
