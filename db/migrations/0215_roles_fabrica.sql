-- 0215 · Roles de fábrica (Gerente de tienda, Encargado de cobros, Cobrador, Vendedor, Contabilidad y finanzas).
-- El servidor central se los agrega una sola vez a cada empresa que ya existía (solo los que no tenga por nombre) y marca la empresa,
-- para no volver a crear un rol que el dueño borró. Las empresas nuevas los traen al crearse.
ALTER TABLE empresas ADD COLUMN IF NOT EXISTS roles_fabrica BOOLEAN NOT NULL DEFAULT FALSE;
