-- 0185 · Recorte: fuera el módulo SALON (peluquería, barbería, uñas y spa).
-- FactHome es para mueblerías y, en la fase 2, tiendas por departamentos: las citas, estilistas, sillas
-- y comisiones por servicio no aplican. Las ventas que se cobraron desde una cita se quedan intactas.

DROP TABLE IF EXISTS salon_comisiones;
DROP TABLE IF EXISTS salon_citas;
DROP TABLE IF EXISTS salon_sillas;
DROP TABLE IF EXISTS salon_estilistas;
DROP TABLE IF EXISTS salon_servicios;

UPDATE empresas SET modulos_extra = array_remove(modulos_extra, 'SALON') WHERE 'SALON' = ANY (modulos_extra);
ALTER TABLE empresas DROP CONSTRAINT IF EXISTS empresas_modulos_extra_check;
ALTER TABLE empresas ADD CONSTRAINT empresas_modulos_extra_check CHECK (modulos_extra <@ ARRAY['BOUTIQUE']::TEXT[]);

UPDATE roles SET permisos = array_remove(permisos, 'admin.salon') WHERE 'admin.salon' = ANY (permisos);
