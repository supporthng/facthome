import { Decimal } from "decimal.js";
import { compararCodigos } from "./catalogo-fabrica.js";

/**
 * Estados financieros a partir de las sumas del debe y el haber de cada cuenta de detalle: las cuentas de grupo suman a sus hijas.
 * «neto» es debe − haber; el saldo que se muestra sigue la naturaleza de la cuenta (deudora: neto; acreedora: −neto).
 */
export interface CuentaE { id: string; codigo: string; nombre: string; tipo: string; naturaleza: string; padreId: string | null; detalle: boolean; activa: boolean }
export interface Sumas { antes: { debe: Decimal.Value; haber: Decimal.Value }; periodo: { debe: Decimal.Value; haber: Decimal.Value } }
export interface FilaE { id: string; codigo: string; nombre: string; tipo: string; naturaleza: string; nivel: number; detalle: boolean; activa: boolean;
  saldoAntes: string; debe: string; haber: string; saldo: string; neto: Decimal; netoAntes: Decimal }

export function arbolDeSaldos(cuentas: CuentaE[], sumas: Map<string, Sumas>): FilaE[] {
  const acc = new Map(cuentas.map((c) => [c.id, { da: new Decimal(0), ha: new Decimal(0), d: new Decimal(0), h: new Decimal(0) }]));
  const porId = new Map(cuentas.map((c) => [c.id, c]));
  for (const [id, s] of sumas) {
    // cada cuenta suma a sí misma y a todos sus grupos de arriba
    for (let k = porId.get(id); k; k = k.padreId ? porId.get(k.padreId) : undefined) {
      const a = acc.get(k.id)!;
      a.da = a.da.plus(s.antes.debe); a.ha = a.ha.plus(s.antes.haber); a.d = a.d.plus(s.periodo.debe); a.h = a.h.plus(s.periodo.haber);
    }
  }
  const signo = (c: CuentaE, n: Decimal) => (c.naturaleza === "DEUDORA" ? n : n.neg());
  return [...cuentas].sort((a, b) => compararCodigos(a.codigo, b.codigo)).map((c) => {
    const a = acc.get(c.id)!;
    const netoAntes = a.da.minus(a.ha), neto = netoAntes.plus(a.d).minus(a.h);
    return { id: c.id, codigo: c.codigo, nombre: c.nombre, tipo: c.tipo, naturaleza: c.naturaleza, nivel: c.codigo.split(".").length, detalle: c.detalle, activa: c.activa,
      saldoAntes: signo(c, netoAntes).toFixed(2), debe: a.d.toFixed(2), haber: a.h.toFixed(2), saldo: signo(c, neto).toFixed(2), neto, netoAntes };
  });
}

/** Neto (debe − haber, con lo de antes incluido) de todas las cuentas de detalle de un tipo */
export const netoDeTipo = (filas: FilaE[], tipo: string) => filas.filter((f) => f.detalle && f.tipo === tipo).reduce((s, f) => s.plus(f.neto), new Decimal(0));
/** Lo mismo, solo lo del período */
export const movimientoDeTipo = (filas: FilaE[], tipo: string) => filas.filter((f) => f.detalle && f.tipo === tipo).reduce((s, f) => s.plus(f.neto).minus(f.netoAntes), new Decimal(0));
