-- 0193 · Cargos de la factura (mueblería): flete y armado. Cada uno es un servicio del catálogo que la empresa elige
-- en Datos de la empresa; en la factura se agregan con un botón y, si el servicio es de precio libre, se escribe el monto.
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS cargo_flete_id UUID REFERENCES productos(id);
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS cargo_armado_id UUID REFERENCES productos(id);
