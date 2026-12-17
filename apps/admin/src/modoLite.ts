/**
 * FactHome Lite (plan Básico): la administración lo fija al abrir (App.tsx) y las pantallas compartidas lo consultan
 * para mostrarse en su forma corta (p. ej. la venta en una sola pantalla, sin pestañas).
 */
let lite = false;
export const fijarModoLite = (v: boolean) => { lite = v; };
export const esModoLite = () => lite;
