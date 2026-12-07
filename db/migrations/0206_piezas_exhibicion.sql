-- 0206 · Piezas de exhibición o con detalle: unidades de un producto que se venden a un precio especial (el mueble del piso de venta, uno
-- con un rayón…). La pieza es parte de la existencia normal del producto; aquí solo se marca cuántas hay, en qué sucursal, su precio y por
-- qué. Al venderla se cobra ese precio sin pedir permiso de precio libre (ya lo autorizó quien la registró) y baja lo disponible.
CREATE TABLE IF NOT EXISTS piezas_exhibicion (
    id           UUID PRIMARY KEY,
    empresa_id   UUID NOT NULL REFERENCES empresas(id),
    sucursal_id  UUID NOT NULL REFERENCES sucursales(id),
    producto_id  UUID NOT NULL REFERENCES productos(id),
    condicion    VARCHAR(10) NOT NULL DEFAULT 'EXHIBICION' CHECK (condicion IN ('EXHIBICION','DETALLE')),
    nota         VARCHAR(200),
    precio       NUMERIC(14,2) NOT NULL CHECK (precio > 0),
    cantidad     NUMERIC(12,3) NOT NULL CHECK (cantidad > 0),
    disponible   NUMERIC(12,3) NOT NULL CHECK (disponible >= 0),
    activo       BOOLEAN NOT NULL DEFAULT true,
    creado_por   UUID REFERENCES usuarios(id),
    creado_en    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_piezas_exhibicion_producto ON piezas_exhibicion (sucursal_id, producto_id) WHERE activo AND disponible > 0;
-- Qué línea de venta se llevó una pieza (para el historial y para devolverla si se anula)
ALTER TABLE venta_items ADD COLUMN IF NOT EXISTS pieza_exhibicion_id UUID REFERENCES piezas_exhibicion(id);
