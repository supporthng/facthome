import "./uuid-compat";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@fontsource-variable/plus-jakarta-sans"; // letra de la marca, incluida en la app (funciona sin internet)
import "./estilos.css";
import { iniciarEscalaAdmin } from "./escala";
import { iniciarModoTema } from "./modoTema";

iniciarEscalaAdmin();
iniciarModoTema();


createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Instalable como app (escritorio y celular)
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}
