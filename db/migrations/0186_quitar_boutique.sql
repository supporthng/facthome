-- 0186 · Recorte: fuera el módulo BOUTIQUE (modelos con tallas y colores) y, con él, los módulos extra de la empresa.
-- Los artículos que se crearon como talla y color de un modelo siguen siendo productos normales (con su
-- existencia, código y precio); solo se pierde el agrupamiento por modelo.

DROP TABLE IF EXISTS producto_variante;
DROP TABLE IF EXISTS modelos_prenda;

ALTER TABLE empresas DROP CONSTRAINT IF EXISTS empresas_modulos_extra_check;
ALTER TABLE empresas DROP COLUMN IF EXISTS modulos_extra;
