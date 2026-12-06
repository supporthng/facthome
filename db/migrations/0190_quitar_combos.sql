-- 0190 · Recorte: fuera los combos (un producto que al venderse descuenta cada componente del inventario).
-- Eran del supermercado de FactPOS. Los combos que existan quedan inactivos como productos normales: no se
-- borran porque tienen ventas. Las ventas y el kardex ya registrados no cambian.

DROP VIEW IF EXISTS rpt_consumo_insumos;
DROP VIEW IF EXISTS v_existencia_combos;
DROP TABLE IF EXISTS producto_componentes;

UPDATE productos SET tipo = 'INVENTARIABLE', activo = FALSE WHERE tipo = 'COMBO';
ALTER TABLE productos DROP CONSTRAINT IF EXISTS productos_tipo_check;
ALTER TABLE productos ADD CONSTRAINT productos_tipo_check CHECK (tipo IN ('INVENTARIABLE','SERVICIO'));
