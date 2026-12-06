-- 0184 · FactHome no lleva mesas (restaurante, bar, discoteca, comida rápida: eran de FactPOS).
-- Se borran salón, mesas, reservas, cuentas abiertas, comandas, estaciones, modificadores, platos agotados, aforo,
-- vales de consumo, control de cortesías y reparto de propina, y la propina legal (columna de ventas y planilla de impuestos).

-- Vistas que leen lo que se borra
DROP VIEW IF EXISTS rpt_control_cuentas;
DROP VIEW IF EXISTS rpt_entradas_noche;

-- Tablas (de las que dependen hacia las que dependen)
DROP TABLE IF EXISTS propina_reparto;
DROP TABLE IF EXISTS vales_consumo;
DROP TABLE IF EXISTS control_cuentas;
DROP TABLE IF EXISTS aforo_eventos;
DROP TABLE IF EXISTS platos_agotados;
DROP TABLE IF EXISTS reservas;
DROP TABLE IF EXISTS comanda_lineas;
DROP TABLE IF EXISTS comandas;
DROP TABLE IF EXISTS estacion_categorias;
DROP TABLE IF EXISTS estaciones;
DROP TABLE IF EXISTS cuenta_ventas;
DROP TABLE IF EXISTS cuenta_lineas;
DROP TABLE IF EXISTS cuenta_asientos;
DROP TABLE IF EXISTS cuentas;
DROP TABLE IF EXISTS mesas;
DROP TABLE IF EXISTS modificador_grupos;
DROP TABLE IF EXISTS modificadores;

-- Columnas
ALTER TABLE ventas DROP COLUMN IF EXISTS propina_legal;
ALTER TABLE productos DROP COLUMN IF EXISTS vale_consumos;
ALTER TABLE empresas DROP COLUMN IF EXISTS aforo_activo, DROP COLUMN IF EXISTS aforo_maximo, DROP COLUMN IF EXISTS aforo_categoria_id;

-- Propina legal en la planilla de impuestos
DROP INDEX IF EXISTS ux_impuestos_propina;
DELETE FROM impuestos WHERE tipo = 'PROPINA';
ALTER TABLE impuestos DROP CONSTRAINT IF EXISTS impuestos_tipo_check;
ALTER TABLE impuestos ADD CONSTRAINT impuestos_tipo_check CHECK (tipo IN ('ITBIS','ISC','OTRO'));

-- Tipos de negocio y módulos: los de mesas pasan a tienda; MESAS deja de existir
UPDATE empresas SET tipo_negocio = 'TIENDA' WHERE tipo_negocio IN ('RESTAURANTE','BAR','DISCOTECA','COMIDA_RAPIDA');
ALTER TABLE empresas DROP CONSTRAINT IF EXISTS empresas_tipo_negocio_check;
ALTER TABLE empresas ADD CONSTRAINT empresas_tipo_negocio_check CHECK (tipo_negocio IN ('TIENDA','MUEBLERIA'));
UPDATE empresas SET modulos_extra = array_remove(modulos_extra, 'MESAS') WHERE 'MESAS' = ANY (modulos_extra);
ALTER TABLE empresas DROP CONSTRAINT IF EXISTS empresas_modulos_extra_check;
ALTER TABLE empresas ADD CONSTRAINT empresas_modulos_extra_check CHECK (modulos_extra <@ ARRAY['SALON','BOUTIQUE']::TEXT[]);

-- Permisos de roles que ya no existen
UPDATE roles SET permisos = array_remove(permisos, 'salon.mesero') WHERE 'salon.mesero' = ANY (permisos);
