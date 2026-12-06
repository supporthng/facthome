-- 0194 · Borradores de venta: el vendedor guarda la venta que está armando para terminarla después (el cliente vuelve
-- mañana, falta confirmar el color…). Cada borrador es de su usuario; se borra solo al facturar o enviar la venta a caja.
CREATE TABLE IF NOT EXISTS ventas_borradores (
    id              UUID PRIMARY KEY,
    empresa_id      UUID NOT NULL REFERENCES empresas(id),
    usuario_id      UUID NOT NULL REFERENCES usuarios(id),
    cliente_nombre  VARCHAR(150),
    lineas          SMALLINT NOT NULL DEFAULT 0,
    total           NUMERIC(14,2) NOT NULL DEFAULT 0,
    datos           JSONB NOT NULL,
    creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
    actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_ventas_borradores_usuario ON ventas_borradores (usuario_id, actualizado_en DESC);
