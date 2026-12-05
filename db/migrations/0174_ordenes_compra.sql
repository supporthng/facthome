-- =====================================================================
-- 0174 · Órdenes de compra a proveedores (mueblería): lo que se le pide al proveedor y cuándo se espera.
--   · ordenes_compra / ordenes_compra_items: la orden, con fecha estimada de llegada y lo recibido por pieza.
--   · ordenes_compra_compras: las compras (factura del proveedor) con que se fue recibiendo la orden.
--   La orden NO mueve inventario ni costos: la mercancía entra por Compras, como siempre, y solo se vincula a la orden.
--   Es operación de la sucursal (no se sincroniza).
-- =====================================================================
CREATE TABLE IF NOT EXISTS ordenes_compra (
    id              UUID PRIMARY KEY,
    empresa_id      UUID NOT NULL REFERENCES empresas(id),
    sucursal_id     UUID NOT NULL REFERENCES sucursales(id),
    numero          BIGINT NOT NULL,                              -- consecutivo por sucursal (OC-0001)
    proveedor_id    UUID NOT NULL REFERENCES proveedores(id),
    estado          VARCHAR(10) NOT NULL DEFAULT 'BORRADOR' CHECK (estado IN ('BORRADOR','ENVIADA','PARCIAL','RECIBIDA','CANCELADA')),
    fecha_pedido    DATE NOT NULL DEFAULT CURRENT_DATE,
    fecha_estimada  DATE,
    notas           TEXT,
    creado_por      UUID REFERENCES usuarios(id),
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (sucursal_id, numero)
);
CREATE INDEX IF NOT EXISTS ix_ordenes_compra_estado ON ordenes_compra (empresa_id, estado, fecha_estimada);

CREATE TABLE IF NOT EXISTS ordenes_compra_items (
    id               UUID PRIMARY KEY,
    orden_id         UUID NOT NULL REFERENCES ordenes_compra(id) ON DELETE CASCADE,
    linea            SMALLINT NOT NULL,
    presentacion_id  UUID NOT NULL REFERENCES presentaciones(id),
    cantidad         NUMERIC(14,3) NOT NULL CHECK (cantidad > 0),
    costo_estimado   NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (costo_estimado >= 0),
    recibido         NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (recibido >= 0),
    UNIQUE (orden_id, presentacion_id)
);

CREATE TABLE IF NOT EXISTS ordenes_compra_compras (
    orden_id   UUID NOT NULL REFERENCES ordenes_compra(id) ON DELETE CASCADE,
    compra_id  UUID NOT NULL REFERENCES compras(id),
    creado_en  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (orden_id, compra_id),
    UNIQUE (compra_id)                                            -- una compra se recibe contra una sola orden
);
