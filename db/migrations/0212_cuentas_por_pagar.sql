-- =====================================================================
-- 0212 · Cuentas por pagar: lo que se debe a los proveedores por las compras a crédito.
--   · proveedores.dias_credito: plazo habitual del proveedor (sugiere el vencimiento de la compra a crédito).
--   · cxp_pagos: cada pago al proveedor, con su número (comprobante), forma y referencia. Se anula, no se borra.
--   · cxp_aplicaciones: a qué facturas (compras) se aplicó cada pago y cuánto.
--   · rpt_cxp_facturas: cada compra a crédito con lo pagado, lo pendiente y los días de atraso.
--   Vive en el servidor central (donde se registran las compras); no baja a las sucursales.
-- =====================================================================
ALTER TABLE proveedores ADD COLUMN IF NOT EXISTS dias_credito SMALLINT NOT NULL DEFAULT 0 CHECK (dias_credito BETWEEN 0 AND 365);

CREATE TABLE IF NOT EXISTS cxp_pagos (
    id            UUID PRIMARY KEY,
    empresa_id    UUID NOT NULL REFERENCES empresas(id),
    proveedor_id  UUID NOT NULL REFERENCES proveedores(id),
    numero        INTEGER NOT NULL,
    fecha         DATE NOT NULL,
    monto         NUMERIC(14,2) NOT NULL CHECK (monto > 0),
    forma         VARCHAR(14) NOT NULL CHECK (forma IN ('EFECTIVO','TRANSFERENCIA','CHEQUE','TARJETA','OTRO')),
    referencia    VARCHAR(60),
    notas         VARCHAR(300),
    anulado       BOOLEAN NOT NULL DEFAULT FALSE,
    anulado_por   UUID REFERENCES usuarios(id),
    anulado_en    TIMESTAMPTZ,
    motivo_anulacion VARCHAR(300),
    usuario_id    UUID REFERENCES usuarios(id),
    creado_en     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (empresa_id, numero)
);
CREATE INDEX IF NOT EXISTS ix_cxp_pagos_proveedor ON cxp_pagos (proveedor_id, fecha DESC);

CREATE TABLE IF NOT EXISTS cxp_aplicaciones (
    pago_id    UUID NOT NULL REFERENCES cxp_pagos(id),
    compra_id  UUID NOT NULL REFERENCES compras(id),
    monto      NUMERIC(14,2) NOT NULL CHECK (monto > 0),
    PRIMARY KEY (pago_id, compra_id)
);
CREATE INDEX IF NOT EXISTS ix_cxp_aplicaciones_compra ON cxp_aplicaciones (compra_id);

CREATE OR REPLACE VIEW rpt_cxp_facturas AS
SELECT c.id AS compra_id, s.empresa_id, c.sucursal_id, c.proveedor_id, c.numero_factura, c.ncf_proveedor, c.fecha_factura,
       COALESCE(c.vence_en, c.fecha_factura) AS vence, c.total,
       COALESCE(pg.pagado, 0) AS pagado,
       c.total - COALESCE(pg.pagado, 0) AS pendiente,
       GREATEST(0, (now() AT TIME ZONE 'America/Santo_Domingo')::date - COALESCE(c.vence_en, c.fecha_factura)) AS dias_atraso
  FROM compras c
  JOIN sucursales s ON s.id = c.sucursal_id
  LEFT JOIN LATERAL (SELECT SUM(a.monto) AS pagado FROM cxp_aplicaciones a JOIN cxp_pagos p ON p.id = a.pago_id
                      WHERE a.compra_id = c.id AND NOT p.anulado) pg ON TRUE
 WHERE c.condicion = 'CREDITO';
