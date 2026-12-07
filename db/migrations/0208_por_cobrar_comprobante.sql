-- 0208 · El tipo de comprobante lo escoge quien arma la venta (vendedor), no la caja: la caja solo cobra.
--   NULL en las ventas por cobrar enviadas antes de este cambio (esas las sigue escogiendo la caja).
ALTER TABLE ventas_por_cobrar ADD COLUMN IF NOT EXISTS tipo_documento VARCHAR(5)
    CHECK (tipo_documento IS NULL OR tipo_documento IN ('E31','E32','B01','B02','B14','B15','B16','SIN'));
