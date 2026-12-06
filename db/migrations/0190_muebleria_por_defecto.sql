-- 0190 · Mueblería como base de FactHome: una empresa nueva es Mueblería salvo que la instalación o la edición digan otro tipo.
-- Las empresas que ya existen conservan su tipo.
ALTER TABLE empresas ALTER COLUMN tipo_negocio SET DEFAULT 'MUEBLERIA';
