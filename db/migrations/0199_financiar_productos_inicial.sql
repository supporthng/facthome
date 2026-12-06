-- 0199 · Financiar solo algunos productos de la factura e inicial fija o en % (punto 4a)
--   · Plan del catálogo: la inicial mínima es un % de lo financiado (PCT) o un monto fijo (FIJA).
--   · Venta por cobrar: qué líneas se financian (NULL = todas); lo demás se paga de contado junto con la inicial.
--   · Contrato: lo pagado de contado y los productos que financia.
ALTER TABLE cxc_planes_catalogo ADD COLUMN IF NOT EXISTS inicial_tipo VARCHAR(4) NOT NULL DEFAULT 'PCT' CHECK (inicial_tipo IN ('PCT','FIJA'));
ALTER TABLE cxc_planes_catalogo ADD COLUMN IF NOT EXISTS inicial_min_monto NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (inicial_min_monto >= 0);
ALTER TABLE ventas_por_cobrar ADD COLUMN IF NOT EXISTS financiar_lineas SMALLINT[];
ALTER TABLE cxc_planes ADD COLUMN IF NOT EXISTS contado NUMERIC(14,2) NOT NULL DEFAULT 0;
ALTER TABLE cxc_planes ADD COLUMN IF NOT EXISTS productos JSONB;
