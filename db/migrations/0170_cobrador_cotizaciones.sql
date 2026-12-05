-- =====================================================================
-- 0170 · Cotizaciones y solicitudes de pedido desde la app del cobrador
--   · cobrador_operaciones admite COTIZACION y PEDIDO (solicitud).
--   · cotizaciones: de dónde salió y si el vendedor pidió convertirla en pedido. El dueño (o quien tenga el permiso) la
--     aprueba convirtiéndola en pedido en la administración, como siempre; la solicitud no crea nada por sí sola.
-- =====================================================================
ALTER TABLE cobrador_operaciones DROP CONSTRAINT IF EXISTS cobrador_operaciones_tipo_check;
ALTER TABLE cobrador_operaciones ADD CONSTRAINT cobrador_operaciones_tipo_check CHECK (tipo IN ('COBRO','GESTION','COTIZACION','PEDIDO'));

ALTER TABLE cotizaciones
    ADD COLUMN IF NOT EXISTS origen                 VARCHAR(10) NOT NULL DEFAULT 'OFICINA' CHECK (origen IN ('OFICINA','COBRADOR')),
    ADD COLUMN IF NOT EXISTS pedido_solicitado_en  TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS pedido_solicitado_por UUID REFERENCES usuarios(id),
    ADD COLUMN IF NOT EXISTS pedido_solicitud_nota TEXT;
