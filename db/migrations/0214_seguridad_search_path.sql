-- Mantener las referencias existentes a public y evitar ocultación por tablas temporales.
ALTER FUNCTION public.fn_inmutable() SET search_path TO pg_catalog, public, pg_temp;
ALTER FUNCTION public.fn_version() SET search_path TO pg_catalog, public, pg_temp;
ALTER FUNCTION public.fn_combo_tocar() SET search_path TO pg_catalog, public, pg_temp;
ALTER FUNCTION public.facthome_cambio_local() SET search_path TO pg_catalog, public, pg_temp;
ALTER FUNCTION public.fn_kardex_aplicar() SET search_path TO pg_catalog, public, pg_temp;
ALTER FUNCTION public.portal_licencia_permanente() SET search_path TO pg_catalog, public, pg_temp;
ALTER FUNCTION public.portal_plan_permanente() SET search_path TO pg_catalog, public, pg_temp;
ALTER FUNCTION public.codigo_conexion() SET search_path TO pg_catalog, public, pg_temp;
