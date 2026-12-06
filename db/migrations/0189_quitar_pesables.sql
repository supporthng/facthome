-- 0189 · Recorte: fuera la venta por peso (productos pesables, etiquetas de balanza y báscula de la caja).
-- Era del supermercado de FactPOS. Las ventas ya registradas con cantidades en libras se conservan tal cual.

UPDATE productos SET unidad_base = 'UND' WHERE es_pesable AND unidad_base = 'LB';
ALTER TABLE productos DROP COLUMN IF EXISTS es_pesable;

-- Equipos de cada caja: ya no se configura la báscula
UPDATE cajas SET equipos = equipos - 'bascula' WHERE equipos ? 'bascula';
