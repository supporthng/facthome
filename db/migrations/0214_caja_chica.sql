-- =====================================================================
-- 0214 · Caja chica (fondo fijo): un monto en efectivo a cargo de un responsable para gastos menores.
--   · cajas_chicas: sucursal, responsable y el fondo fijo.
--   · caja_chica_movimientos: APERTURA y REPOSICION (+, entra efectivo), GASTO (−, con concepto, categoría, a quién se pagó y su NCF
--     para el 606) y AJUSTE (±). La REPOSICION devuelve al fondo lo gastado: marca esos gastos con su reposicion_id.
--     No se borran: se anulan con su motivo (un gasto ya repuesto no se anula).
--   · Si la apertura o la reposición salen de una cuenta bancaria, en Bancos queda una salida de tipo CAJA_CHICA ligada al movimiento.
--   Vive en el servidor central; no baja a las sucursales.
-- =====================================================================
CREATE TABLE IF NOT EXISTS cajas_chicas (
    id              UUID PRIMARY KEY,
    empresa_id      UUID NOT NULL REFERENCES empresas(id),
    sucursal_id     UUID NOT NULL REFERENCES sucursales(id),
    nombre          VARCHAR(60) NOT NULL,
    responsable_id  UUID REFERENCES usuarios(id),
    fondo           NUMERIC(14,2) NOT NULL CHECK (fondo > 0),
    activa          BOOLEAN NOT NULL DEFAULT TRUE,
    creada_en       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_cajas_chicas_nombre ON cajas_chicas (empresa_id, lower(nombre));

CREATE TABLE IF NOT EXISTS caja_chica_movimientos (
    id               UUID PRIMARY KEY,
    caja_chica_id    UUID NOT NULL REFERENCES cajas_chicas(id),
    fecha            DATE NOT NULL,
    tipo             VARCHAR(10) NOT NULL CHECK (tipo IN ('APERTURA','GASTO','REPOSICION','AJUSTE')),
    monto            NUMERIC(14,2) NOT NULL CHECK (monto <> 0),          -- + entra, − sale
    concepto         VARCHAR(200),
    categoria        VARCHAR(40),
    beneficiario     VARCHAR(120),
    ncf              VARCHAR(13),
    itbis            NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (itbis >= 0),
    reposicion_id    UUID REFERENCES caja_chica_movimientos(id),         -- en los gastos: la reposición que los devolvió al fondo
    anulado          BOOLEAN NOT NULL DEFAULT FALSE,
    anulado_por      UUID REFERENCES usuarios(id),
    anulado_en       TIMESTAMPTZ,
    motivo_anulacion VARCHAR(300),
    usuario_id       UUID REFERENCES usuarios(id),
    creado_en        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_caja_chica_mov ON caja_chica_movimientos (caja_chica_id, fecha, creado_en);

ALTER TABLE bancos_movimientos DROP CONSTRAINT IF EXISTS bancos_movimientos_tipo_check;
ALTER TABLE bancos_movimientos ADD CONSTRAINT bancos_movimientos_tipo_check
    CHECK (tipo IN ('DEPOSITO','RETIRO','TRANSFERENCIA','PAGO_PROVEEDOR','CARGO','INTERES','AJUSTE','CAJA_CHICA'));
ALTER TABLE bancos_movimientos ADD COLUMN IF NOT EXISTS caja_chica_mov_id UUID REFERENCES caja_chica_movimientos(id);
