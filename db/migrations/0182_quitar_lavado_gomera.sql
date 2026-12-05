-- 0182 · FactHome no lleva lavado de vehículos ni gomera (eran módulos de FactPOS).
-- Se borran sus tablas y se quitan de los módulos encendidos y de los permisos de los roles.
DROP TABLE IF EXISTS lavado_comisiones;
DROP TABLE IF EXISTS lavado_ordenes;
DROP TABLE IF EXISTS lavado_bahias;
DROP TABLE IF EXISTS lavado_lavadores;
DROP TABLE IF EXISTS lavado_servicios;
DROP TABLE IF EXISTS lavado_vehiculos;
DROP TABLE IF EXISTS producto_neumatico;

UPDATE empresas SET modulos_extra = array_remove(array_remove(modulos_extra, 'LAVADO'), 'GOMERA')
 WHERE modulos_extra && ARRAY['LAVADO', 'GOMERA']::TEXT[];
ALTER TABLE empresas DROP CONSTRAINT IF EXISTS empresas_modulos_extra_check;
ALTER TABLE empresas ADD CONSTRAINT empresas_modulos_extra_check CHECK (modulos_extra <@ ARRAY['MESAS', 'SALON', 'BOUTIQUE']::TEXT[]);

UPDATE roles SET permisos = array_remove(permisos, 'admin.lavado') WHERE 'admin.lavado' = ANY (permisos);
