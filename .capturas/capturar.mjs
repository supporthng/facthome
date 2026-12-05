// Capturas de la pantalla de venta con datos de prueba (rama temporal, no se fusiona).
import { chromium } from "playwright";
const base = "http://localhost:3000";
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const navegador = await chromium.launch();
async function foto(p, n) { await espera(1500); await p.screenshot({ path: `capturas/${n}.png` }); console.log("foto", n); }
async function intentar(nombre, f) { try { await f(); console.log("ok:", nombre); return true; } catch (e) { console.log("no:", nombre, e.message.split("\n")[0]); return false; } }
const codigos = ["7460001000017", "7460002000016", "7460002000016", "7460003000015", "7460003000015", "7460004000014"];

for (const tema of ["claro", "oscuro"]) {
  const ctx = await navegador.newContext({ viewport: { width: 1366, height: 768 }, locale: "es-DO" });
  const p = await ctx.newPage();
  await p.addInitScript((t) => { try { localStorage.setItem("facthome.tema", t); } catch {} }, tema);
  await p.goto(`${base}/terminal/`, { waitUntil: "networkidle" }); await espera(1500);
  await intentar("elegir caja", () => p.locator("button.opcion:not([disabled])").nth(tema === "claro" ? 0 : 1).click({ timeout: 3000 }));
  await espera(1500);
  await intentar("PIN", async () => {
    for (const d of "1111") await p.getByRole("button", { name: d, exact: true }).click({ timeout: 3000 });
    await p.getByRole("button", { name: "OK", exact: true }).click({ timeout: 3000 });
  });
  await espera(2000);
  await intentar("abrir turno", () => p.getByRole("button", { name: "Abrir turno", exact: true }).click({ timeout: 4000 }));
  await p.waitForLoadState("networkidle"); await espera(2500);
  await foto(p, `venta-${tema}-1-vacia`);
  for (const c of codigos) {
    await p.keyboard.type(c, { delay: 10 }); await p.keyboard.press("Enter"); await espera(700);
  }
  await foto(p, `venta-${tema}-2-productos`);
  if (await intentar("cobrar", () => p.getByRole("button", { name: /Cobrar/ }).first().click({ timeout: 4000 }))) {
    await foto(p, `venta-${tema}-3-cobro`);
  }
  await ctx.close();
}
await navegador.close();
