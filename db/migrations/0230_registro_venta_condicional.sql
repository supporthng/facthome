-- 0230 · Registro de los contratos de venta condicional (Ley 483 de 1964)
--   El vendedor debe registrar el contrato dentro de los 30 días de firmado, en la oficina de registro de ventas condicionales
--   del municipio. Sin el registro, reclamar la mercancía si el cliente no paga se complica.
--   Se anota en el contrato: fecha, número (o libro y folio), oficina, lo que costó y una nota.
ALTER TABLE cxc_planes ADD COLUMN IF NOT EXISTS registro_fecha   DATE;
ALTER TABLE cxc_planes ADD COLUMN IF NOT EXISTS registro_numero  VARCHAR(40);
ALTER TABLE cxc_planes ADD COLUMN IF NOT EXISTS registro_oficina VARCHAR(100);
ALTER TABLE cxc_planes ADD COLUMN IF NOT EXISTS registro_costo   NUMERIC(14,2) CHECK (registro_costo >= 0);
ALTER TABLE cxc_planes ADD COLUMN IF NOT EXISTS registro_nota    VARCHAR(200);
ALTER TABLE cxc_planes ADD COLUMN IF NOT EXISTS registro_por     UUID REFERENCES usuarios(id);
ALTER TABLE cxc_planes ADD COLUMN IF NOT EXISTS registro_en      TIMESTAMPTZ;
-- Los activos sin registrar, para la lista de pendientes
CREATE INDEX IF NOT EXISTS ix_cxc_planes_sin_registro ON cxc_planes (empresa_id, creado_en) WHERE registro_fecha IS NULL AND estado = 'ACTIVO';
