-- =====================================================================
-- 0207 · Recuperación de mercancía con los contratos de financiamiento
--   · En cada acta se escoge qué pasa si lo reconocido por la mercancía no cubre lo que se debe del contrato:
--     SIGUE (el cliente sigue debiendo el resto con sus cuotas) o RECUPERADO (el contrato se cierra y el resto se pierde).
--   · El contrato cerrado por una recuperación queda en estado RECUPERADO (no PAGADO).
--   · Se guarda lo que se debía del contrato al aplicar y lo que se dio por perdido, para el resultado de cada recuperación.
-- =====================================================================
ALTER TABLE cxc_planes DROP CONSTRAINT IF EXISTS cxc_planes_estado_check;
ALTER TABLE cxc_planes ADD CONSTRAINT cxc_planes_estado_check CHECK (estado IN ('ACTIVO','PAGADO','CANCELADO','REFINANCIADO','RECUPERADO'));

ALTER TABLE recuperaciones ADD COLUMN IF NOT EXISTS cierre VARCHAR(10) NOT NULL DEFAULT 'SIGUE' CHECK (cierre IN ('SIGUE','RECUPERADO'));
ALTER TABLE recuperaciones ADD COLUMN IF NOT EXISTS deuda_contrato NUMERIC(14,2);
ALTER TABLE recuperaciones ADD COLUMN IF NOT EXISTS perdida NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (perdida >= 0);

-- Lo que ya se había cerrado como PAGADO por una recuperación
UPDATE cxc_planes SET estado = 'RECUPERADO' WHERE estado = 'PAGADO' AND notas LIKE '%Saldado con la recuperación RM-%';
