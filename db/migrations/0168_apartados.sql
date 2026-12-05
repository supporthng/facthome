-- =====================================================================
-- 0168 · Apartados (mueblería): el cliente aparta mercancía y la va pagando, sin factura
--   · apartados: reserva la mercancía en la sucursal (no se puede vender a otro) hasta completar o cancelar.
--   · apartados_pagos: cada abono (con su recibo numerado) y, si cancela, lo devuelto.
--   · Al completar pasa por la caja como una venta por cobrar (de contado o a plazos): ahí se factura, y lo ya abonado entra
--     como pago previo (o como inicial) sin cobrarse otra vez.
--   · apartados_config: días de vigencia y penalidad por cancelar, que define el dueño.
--   Es operación de la sucursal (no se sincroniza).
-- =====================================================================
CREATE TABLE IF NOT EXISTS apartados (
    id                   UUID PRIMARY KEY,
    empresa_id           UUID NOT NULL REFERENCES empresas(id),
    sucursal_id          UUID NOT NULL REFERENCES sucursales(id),
    numero               BIGINT NOT NULL,                        -- consecutivo por sucursal (APA-0001)
    cliente_id           UUID NOT NULL REFERENCES clientes(id),
    items                JSONB NOT NULL,                         -- [{presentacionId, cantidad}]
    total                NUMERIC(14,2) NOT NULL CHECK (total >= 0),   -- referencia al apartar; al completar se recalcula
    pagado               NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (pagado >= 0),
    estado               VARCHAR(10) NOT NULL DEFAULT 'ACTIVO' CHECK (estado IN ('ACTIVO','COMPLETADO','CANCELADO')),
    vence                DATE NOT NULL,
    notas                TEXT,
    creado_por           UUID REFERENCES usuarios(id),
    creado_en            TIMESTAMPTZ NOT NULL DEFAULT now(),
    venta_por_cobrar_id  UUID REFERENCES ventas_por_cobrar(id),  -- mientras la caja no la cobre
    venta_id             UUID,                                   -- la factura con que se completó
    cerrado_en           TIMESTAMPTZ,
    cerrado_por          UUID REFERENCES usuarios(id),
    motivo_cancelacion   TEXT,
    penalidad            NUMERIC(14,2),
    devuelto             NUMERIC(14,2),
    UNIQUE (sucursal_id, numero)
);
CREATE INDEX IF NOT EXISTS ix_apartados_estado ON apartados (sucursal_id, estado);
CREATE INDEX IF NOT EXISTS ix_apartados_cliente ON apartados (cliente_id, creado_en DESC);

CREATE TABLE IF NOT EXISTS apartados_pagos (
    id           UUID PRIMARY KEY,
    apartado_id  UUID NOT NULL REFERENCES apartados(id) ON DELETE CASCADE,
    tipo         VARCHAR(10) NOT NULL CHECK (tipo IN ('ABONO','DEVOLUCION')),
    monto        NUMERIC(14,2) NOT NULL CHECK (monto > 0),
    forma_pago   VARCHAR(15) NOT NULL,
    referencia   VARCHAR(60),
    recibo_id    UUID REFERENCES recibos_ingreso(id),
    usuario_id   UUID REFERENCES usuarios(id),
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_apartados_pagos ON apartados_pagos (apartado_id, creado_en);

CREATE TABLE IF NOT EXISTS apartados_config (
    empresa_id    UUID PRIMARY KEY REFERENCES empresas(id),
    dias          INTEGER NOT NULL DEFAULT 30 CHECK (dias BETWEEN 1 AND 365),
    penalidad_pct NUMERIC(5,2) NOT NULL DEFAULT 10 CHECK (penalidad_pct BETWEEN 0 AND 100)
);

-- Los abonos de un apartado también llevan recibo numerado
ALTER TABLE recibos_ingreso DROP CONSTRAINT IF EXISTS recibos_ingreso_tipo_check;
ALTER TABLE recibos_ingreso ADD CONSTRAINT recibos_ingreso_tipo_check CHECK (tipo IN ('INICIAL','ABONO','APARTADO'));

-- La venta por cobrar que nace de un apartado: cuánto ya se pagó (entra a la factura como pago previo, no se cobra otra vez)
ALTER TABLE ventas_por_cobrar
    ADD COLUMN IF NOT EXISTS apartado_id UUID REFERENCES apartados(id),
    ADD COLUMN IF NOT EXISTS pago_previo NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (pago_previo >= 0);
