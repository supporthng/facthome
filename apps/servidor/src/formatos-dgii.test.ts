import { describe, expect, it } from "vitest";
import { archivo, linea606, linea607, linea608, nombreArchivo, tipoId, NCF_VALIDO } from "./formatos-dgii.js";

describe("formatos de envío de la DGII", () => {
  it("tipo de identificación por la cantidad de dígitos", () => {
    expect(tipoId("1-01-23456-7")).toBe("1");
    expect(tipoId("001-0000000-9")).toBe("2");
    expect(tipoId("AB123", true)).toBe("3");
    expect(tipoId(null)).toBe("");
    expect(NCF_VALIDO.test("B0100000001")).toBe(true);
    expect(NCF_VALIDO.test("E310000000001")).toBe(true);
    expect(NCF_VALIDO.test("B01-0001")).toBe(false);
  });
  it("606: 23 campos, códigos de dos dígitos, totales calculados", () => {
    const l = linea606({ rnc: "101-01010-1", tipoBienes: "9", ncf: "B0100000005", fecha: "2026-11-03", fechaPago: "2026-11-03",
      servicios: 0, bienes: "1000", itbis: "180", formaPago: "1" });
    const c = l.split("|");
    expect(c).toHaveLength(23);
    expect(l).toBe("101010101|1|09|B0100000005||20261103|20261103|0.00|1000.00|1000.00|180.00||||180.00||||||||01");
  });
  it("607: 23 campos y formas de venta", () => {
    const l = linea607({ documento: "00100000009", ncf: "B0100000010", tipoIngreso: "1", fecha: "2026-11-05", monto: "5000", itbis: "900",
      efectivo: "1000", chequeTransferencia: 0, tarjeta: 0, credito: "4900", otras: 0 });
    expect(l.split("|")).toHaveLength(23);
    expect(l).toBe("00100000009|2|B0100000010||01|20261105||5000.00|900.00||||||||1000.00|||4900.00|||");
  });
  it("608 y el archivo con su encabezado", () => {
    const a = archivo("608", "130000000", "202611", [linea608({ ncf: "B0200000003", fecha: "2026-11-09", tipoAnulacion: "4" })]);
    expect(a).toBe("608|130000000|202611|1\r\nB0200000003|20261109|04\r\n");
    expect(nombreArchivo("606", "1-30-00000-0", "202611")).toBe("DGII_F_606_130000000_202611.TXT");
  });
});
