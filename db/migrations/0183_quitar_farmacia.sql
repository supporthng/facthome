-- 0183 · FactHome no lleva farmacia (era una edición de FactPOS).
-- Se borran la receta de los controlados y los datos del medicamento. Las ubicaciones del almacén (estante › nivel › posición)
-- se quedan, con un nombre neutral, porque la mueblería las usa para su bodega.
DROP TABLE IF EXISTS venta_recetas;
DROP TABLE IF EXISTS producto_farmacia;
ALTER TABLE ventas_por_cobrar DROP COLUMN IF EXISTS receta;

ALTER TABLE IF EXISTS farmacia_ubicaciones RENAME TO almacen_ubicaciones;

-- Las empresas que estuvieran como farmacia pasan a tienda; el tipo deja de existir
UPDATE empresas SET tipo_negocio = 'TIENDA' WHERE tipo_negocio = 'FARMACIA';
ALTER TABLE empresas DROP CONSTRAINT IF EXISTS empresas_tipo_negocio_check;
ALTER TABLE empresas ADD CONSTRAINT empresas_tipo_negocio_check
    CHECK (tipo_negocio IN ('TIENDA','RESTAURANTE','BAR','DISCOTECA','COMIDA_RAPIDA','MUEBLERIA'));
