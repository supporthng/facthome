-- =====================================================================
-- 0213 · Bancos: cuentas bancarias de la empresa y sus movimientos.
--   · bancos_cuentas: banco, nombre, número, tipo y moneda, con su saldo inicial a una fecha.
--   · bancos_movimientos: cada entrada (+) o salida (−) de la cuenta: depósitos (también el efectivo de un cierre de caja),
--     retiros, transferencias entre cuentas (dos movimientos con el mismo transferencia_id), pagos a proveedores, cargos e intereses
--     del banco y ajustes. No se borran: se anulan con su motivo. «conciliado» queda para la conciliación con el estado del banco.
--   · El saldo de la cuenta es su saldo inicial más los movimientos no anulados.
--   Vive en el servidor central; no baja a las sucursales.
-- =====================================================================
CREATE TABLE IF NOT EXISTS bancos_cuentas (
    id                  UUID PRIMARY KEY,
    empresa_id          UUID NOT NULL REFERENCES empresas(id),
    banco               VARCHAR(60) NOT NULL,
    nombre              VARCHAR(60) NOT NULL,
    numero              VARCHAR(30),
    tipo                VARCHAR(10) NOT NULL DEFAULT 'CORRIENTE' CHECK (tipo IN ('CORRIENTE','AHORROS','OTRA')),
    moneda              VARCHAR(3) NOT NULL DEFAULT 'DOP' CHECK (moneda IN ('DOP','USD','EUR')),
    saldo_inicial       NUMERIC(14,2) NOT NULL DEFAULT 0,
    fecha_saldo_inicial DATE NOT NULL DEFAULT CURRENT_DATE,
    activa              BOOLEAN NOT NULL DEFAULT TRUE,
    creada_en           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_bancos_cuentas_nombre ON bancos_cuentas (empresa_id, lower(nombre));

CREATE TABLE IF NOT EXISTS bancos_movimientos (
    id                UUID PRIMARY KEY,
    empresa_id        UUID NOT NULL REFERENCES empresas(id),
    cuenta_id         UUID NOT NULL REFERENCES bancos_cuentas(id),
    fecha             DATE NOT NULL,
    tipo              VARCHAR(14) NOT NULL CHECK (tipo IN ('DEPOSITO','RETIRO','TRANSFERENCIA','PAGO_PROVEEDOR','CARGO','INTERES','AJUSTE')),
    monto             NUMERIC(14,2) NOT NULL CHECK (monto <> 0),          -- + entra, − sale
    descripcion       VARCHAR(200),
    referencia        VARCHAR(60),
    transferencia_id  UUID,                                               -- las dos patas de una transferencia entre cuentas
    turno_id          UUID REFERENCES turnos(id),                         -- depósito del efectivo de un cierre de caja
    cxp_pago_id       UUID REFERENCES cxp_pagos(id),                      -- pago a un proveedor
    conciliado        BOOLEAN NOT NULL DEFAULT FALSE,
    anulado           BOOLEAN NOT NULL DEFAULT FALSE,
    anulado_por       UUID REFERENCES usuarios(id),
    anulado_en        TIMESTAMPTZ,
    motivo_anulacion  VARCHAR(300),
    usuario_id        UUID REFERENCES usuarios(id),
    creado_en         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_bancos_mov_cuenta ON bancos_movimientos (cuenta_id, fecha, creado_en);
CREATE INDEX IF NOT EXISTS ix_bancos_mov_turno ON bancos_movimientos (turno_id) WHERE turno_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_bancos_mov_pago ON bancos_movimientos (cxp_pago_id) WHERE cxp_pago_id IS NOT NULL;

-- El pago a un proveedor puede salir de una cuenta bancaria
ALTER TABLE cxp_pagos ADD COLUMN IF NOT EXISTS cuenta_id UUID REFERENCES bancos_cuentas(id);
