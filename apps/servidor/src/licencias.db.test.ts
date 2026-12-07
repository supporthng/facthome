import { afterAll, describe, expect, it } from "vitest";

/**
 * Llaves de licencias sin paso manual, contra PostgreSQL de verdad (sin PRUEBAS_DB=1 se salta).
 * El portal genera su par, guarda la privada cifrada y firma; una instalación fija la pública y verifica sin internet.
 */
const conBase = process.env.PRUEBAS_DB === "1";

describe.skipIf(!conBase)("llaves de licencias automáticas (con base de datos)", () => {
  afterAll(async () => {
    const { pool } = await import("./db.js");
    await pool.end().catch(() => undefined);
  });

  it("el portal genera su llave una sola vez, la guarda cifrada y la instalación verifica con la pública fijada", async () => {
    const antes = { priv: process.env.LICENCIAS_CLAVE_PRIVADA, pub: process.env.LICENCIAS_CLAVE_PUBLICA, ses: process.env.SESION_SECRETO };
    delete process.env.LICENCIAS_CLAVE_PRIVADA; delete process.env.LICENCIAS_CLAVE_PUBLICA;
    process.env.SESION_SECRETO = "secreto-de-prueba-inventado";
    try {
      const { pool } = await import("./db.js");
      await pool.query("DELETE FROM licencias_llave");
      const l = await import("./licencia/llaves.js");
      const n = await import("./licencia/nucleo.js");
      const a = await l.llavesPortal();
      const guardada = (await pool.query<{ privada_cifrada: string; publica: string; secreto_fuente: string }>("SELECT * FROM licencias_llave WHERE id = 1")).rows[0]!;
      expect(guardada.publica).toBe(a.publica);
      expect(guardada.secreto_fuente).toBe("SESION_SECRETO");
      expect(guardada.privada_cifrada).not.toContain(a.privada); // no se guarda en claro
      // otra vez (otro proceso): la misma llave, no una nueva
      l.olvidarLlavesPortal();
      expect((await l.llavesPortal()).publica).toBe(a.publica);
      // firma y verificación con la pública fijada
      const token = n.firmarLicencia({ v: 1, id: "lic", cliente: { id: "c", nombre: "Tienda de prueba", slug: "prueba", rnc: null }, instalacion: "i",
        sucursales: 1, modulos: [], emitida: new Date().toISOString(), vence: "2099-12-31" } as never, a.privada);
      n.fijarLlavePublica(a.publica);
      expect(n.leerLicencia(token).cliente.nombre).toBe("Tienda de prueba");
      // con otro secreto no se puede abrir
      expect(() => l.descifrar(guardada.privada_cifrada, "otro")).toThrow();
      // la instalación fija la pública la primera vez y rechaza una distinta
      await pool.query("INSERT INTO licencia (id, instalacion_id) VALUES (1, gen_random_uuid()) ON CONFLICT (id) DO NOTHING");
      await pool.query("UPDATE licencia SET llave_publica = NULL WHERE id = 1");
      await l.recibirLlavePublica(a.publica);
      expect((await pool.query<{ k: string }>("SELECT llave_publica AS k FROM licencia WHERE id = 1")).rows[0]!.k).toBe(a.publica);
      const { generateKeyPairSync } = await import("node:crypto");
      const otra = generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" }).toString("base64");
      await expect(l.recibirLlavePublica(otra)).rejects.toThrow(/distinta/);
    } finally {
      for (const [k, v] of [["LICENCIAS_CLAVE_PRIVADA", antes.priv], ["LICENCIAS_CLAVE_PUBLICA", antes.pub], ["SESION_SECRETO", antes.ses]] as const) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    }
  });
});
