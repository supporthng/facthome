# Marca FactHome

**Símbolo:** la F de Factura sube y se dobla en el techo de una casa, en un solo trazo.
El brazo del medio va en color (miel): la cuota que avanza. Dentro de la aplicación, ese brazo
puede tomar el color principal de la marca de cada tienda.

## Archivos

- `facthome.svg` · ícono principal (app, escritorio, pestaña): fondo azul marino, trazo crema, brazo miel
- `facthome-simbolo.svg` · símbolo sin fondo, para fondos oscuros
- `facthome-simbolo-claro.svg` · símbolo sin fondo, para fondos claros (azul marino y azul)
- `facthome-maskable.svg` · ícono para instalar en Android (zona segura)
- `facthome-mono.svg` · un solo color (`currentColor`): ticket térmico, sellos, documentos
- `facthome.ico` · Windows, 10 tamaños (16 a 256 px); de 48 px para abajo el trazo es más grueso

Los PNG de `apps/*/public/iconos` y `apps/*-android/.../mipmap-*` salen de estos SVG.

## Colores

| Nombre    | Hex       | Uso                                     |
|-----------|-----------|-----------------------------------------|
| Azul marino | `#0F2744` | fondo del ícono, menú lateral, textos |
| Azul        | `#1559B5` | «Home» del nombre, botones y enlaces principales |
| Fondo       | `#F3F6FA` | fondo de las pantallas claras         |
| Crema       | `#F7F0E6` | trazo del símbolo sobre azul marino   |
| Miel        | `#E9A23B` | brazo del medio, acentos sobre azul marino (nunca texto sobre blanco) |

Estados: al día `#1E7A3C`, por vencer `#8A5A00`, en mora `#C62828`, siempre con una palabra al lado.
La paleta cálida anterior (tinta `#231B16` y terracota `#B44D27`) quedó en desuso en diciembre de 2026.

## Letra

**Plus Jakarta Sans**: ExtraBold (800) para el nombre, SemiBold (600) para títulos, Regular (400) para textos.
El nombre se escribe `Fact` en azul marino y `Home` en azul, con el espaciado un poco cerrado (−3 %).

## Reglas

- No girar, estirar ni cambiar los colores del símbolo (salvo el brazo, con el color de la tienda).
- Espacio libre alrededor: al menos la mitad del ancho del símbolo.
- Tamaño mínimo: 16 px en pantalla, 8 mm impreso.
