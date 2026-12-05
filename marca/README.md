# Marca FactHome

**Símbolo:** la F de Factura sube y se dobla en el techo de una casa, en un solo trazo.
El brazo del medio va en color (miel): la cuota que avanza. Dentro de la aplicación, ese brazo
puede tomar el color principal de la marca de cada tienda.

## Archivos

- `facthome.svg` · ícono principal (app, escritorio, pestaña): fondo tinta, trazo crema, brazo miel
- `facthome-simbolo.svg` · símbolo sin fondo, para fondos oscuros
- `facthome-simbolo-claro.svg` · símbolo sin fondo, para fondos claros (tinta y terracota)
- `facthome-maskable.svg` · ícono para instalar en Android (zona segura)
- `facthome-mono.svg` · un solo color (`currentColor`): ticket térmico, sellos, documentos
- `facthome.ico` · Windows, 10 tamaños (16 a 256 px); de 48 px para abajo el trazo es más grueso

Los PNG de `apps/*/public/iconos` y `apps/*-android/.../mipmap-*` salen de estos SVG.

## Colores

| Nombre    | Hex       | Uso                                     |
|-----------|-----------|-----------------------------------------|
| Tinta     | `#231B16` | fondo del ícono, textos, pantallas oscuras |
| Crema     | `#F7F0E6` | trazo del símbolo, fondos claros        |
| Miel      | `#E9A23B` | brazo del medio, acentos                |
| Terracota | `#B44D27` | «Home» del nombre, botones principales  |

## Letra

**Plus Jakarta Sans**: ExtraBold (800) para el nombre, SemiBold (600) para títulos, Regular (400) para textos.
El nombre se escribe `Fact` en tinta y `Home` en terracota, con el espaciado un poco cerrado (−3 %).

## Reglas

- No girar, estirar ni cambiar los colores del símbolo (salvo el brazo, con el color de la tienda).
- Espacio libre alrededor: al menos la mitad del ancho del símbolo.
- Tamaño mínimo: 16 px en pantalla, 8 mm impreso.
