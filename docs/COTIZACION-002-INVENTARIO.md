# COTIZACIÓN

| | |
|---|---|
| **N°** | 002-2026 |
| **Fecha** | 23 de noviembre de 2026 |
| **Validez** | 30 días |
| **Cliente** | Lo Más Rico — Oscar Villarroel |
| **Proveedor** | DP Sistemas |
| **Objeto** | Módulo de inventario según la carta y la operación actual del local |
| **Referencia** | Cotización 001-2026, del 17 de septiembre de 2026 |

---

## 1. Relación con la cotización anterior

La cotización 001-2026 adaptó el sistema al salón, la caja, la cocina, el para llevar y la tienda online. En esa cotización el inventario quedó en pausa. La reactivación —encender el módulo que ya existía— quedó incluida en la mantención mensual, cuando el local pudiera mantenerlo al día.

Esa reactivación no es este trabajo. El módulo en pausa calcula el consumo con las reglas de una receta por producto. La carta y la venta de hoy no usan esa forma. Encenderlo descontaría mal y, en algunos platos, puede cortar la venta.

Este documento cotiza un módulo nuevo, aparte de la mantención. La carga diaria de stock sigue siendo operación del local, como ya decía la cotización 001-2026.

---

## 2. Situación actual

El local vende por salón, caja, cocina, QR de mesa y tienda online. El inventario está apagado en el menú y no mueve stock.

El sistema igual arma una lista de insumos con las reglas viejas y la guarda en la venta. Esa lista no se usa para descontar. Si se usara hoy, no coincidiría con el plato que se cobró.

La pantalla que existe es una bodega: comprar, contar, merma y producir una base. La otra pantalla es una receta por producto, con un peso en kilos y un simulador de ceviche de 250 g a 1 kg. No muestra el plato como se vende.

---

## 3. Modificadores

El inventario no lee los roles actuales del modificador (tamaño, receta, salsa, sabor, quitar verduras, cantidad, sugerencia). Sigue leyendo el nombre del grupo y un número con unidad.

| Modificador | Cómo se vende ahora | Qué anota el inventario actual |
|---|---|---|
| **Formato** | La opción se llama «350» o «250», sin unidad. «1 kg» sí trae unidad. El precio que ve el cliente es el total de esa opción. | Solo reconoce un número seguido de g, kg, ml, cc o l. «350» no cuenta. Si ninguna opción trae unidad, anota el kilo de la receta. Un 350 queda como kilo. Si otra opción del mismo plato trae gramos, se queda con el número más alto. |
| **Proteína** | El grupo se llama Proteínas. Se eligen una a tres. Repetir una opción puede subir la cantidad de toda la línea. | Parte los gramos con la tabla del ceviche (en 1 kg: 360 g una proteína; 180 y 180 si son iguales; 240 y 120 si hay premium). El nombre repetido entra una sola vez. Si la cantidad de la línea queda en 2, duplica el plato entero. Si el nombre no existe en el inventario y el plato tiene receta, la venta se corta. «Camarón mango» puede calzar con «Camarón». |
| **Quita las verduras** | Es un recargo de $600. El grupo se llama «Quita las verduras». | Busca las palabras «quitar», «remover» o «sin ». «Quita» no entra. No saca verdura y no pasa peso a la proteína. Las verduras de la receta se anotan completas. |
| **Salsa y sabor** | Son opciones del plato. No cambian el gramaje. | No tienen regla. Si la opción tiene receta propia, puede reemplazar la receta del plato y después partirla como ceviche. Si está amarrada a un insumo, suma una unidad, y no la suma si ese insumo ya estaba. |
| **Pack, promo 2x y cantidad** | El pack y el 2x cobran el precio de esa opción. La cantidad de la comanda es la cantidad de la línea. | No lee el rol Cantidad ni el precio final. Si la cantidad queda en 1 y el «10» o el «2x» solo está en el nombre, anota una receta. Si la cantidad queda en 2, duplica salmón, base y verdura. |
| **Extras y limonada** | En la web van en un paso del plato. En caja, QR y salón se venden como otro producto de la grilla. | Un grupo cuyo nombre contiene «extra» busca el insumo por nombre y anota 30 en la unidad del insumo. Si el insumo está en kilos, la nota queda en 30 kilos. «Extras Lo Más Rico» entra por esa regla. La limonada no. En caja y salón el extra es otra línea: si ese producto no tiene receta, no anota nada. |
| **Agrandar** | En web y caja es un botón al cierre, que cambia el formato. En QR y salón no se ofrece. El grupo viejo «agranda tu ceviche» ya no se pregunta. | Solo se entera si el nombre del formato nuevo trae g o kg. |

---

## 4. Otros cambios desde la reapertura

La reapertura de esta base es el 17 de octubre de 2026. Estos cambios no están en la cotización 001-2026 y el inventario en pausa no los entiende.

- **Repetir una opción.** Desde el 18 de octubre, marcar la misma opción varias veces puede subir la cantidad del plato. El inventario multiplica toda la receta, no solo el extra.
- **Platos solo de caja.** Desde el 21 de octubre se puede cobrar en caja un producto oculto en la web. Si no tiene receta, se vende y no descuenta nada.
- **Máquina antes de la venta.** El débito y el crédito se cobran en la Point y la venta se guarda después. Si se cierra la página, el dinero ya salió y no hay plato. El caso del 23 de noviembre ($37.600, venta 1208) se recuperó a mano y no tiene lista de insumos.
- **Web y caja en momentos distintos.** La web armaría el descuento al aprobar Mercado Pago, y si falta stock igual descontaría, porque el pago ya está hecho. La caja, con el inventario prendido, rechazaría la venta antes de cobrar.
- **Aviso doble de Mercado Pago.** El descuento de la web queda dentro del primer aviso. El segundo no vuelve a descontar. Esa protección hay que conservarla.
- **Propina y despacho.** No son insumos. La propina quedó fuera del total. El envío a veces va dentro del total y a veces en cero. El margen del plato tiene que usar el precio de esa opción, no el total del ticket.
- **Anular una tanda de mesa.** Con el salón y el QR, cancelar una tanda saca esos platos y borra la lista de insumos. No devuelve stock. El inventario viejo solo devuelve insumos cuando se anula la venta entera.
- **Cantidad del pack.** La cantidad impresa es packs o unidades. El inventario además escala por gramos. Usar las dos cosas a la vez multiplica de más.

Alarmas de cocina, correos, fotos, horarios y el botón de PedidosYa no cambian el consumo de insumos.

---

## 5. Alcance del módulo nuevo

Se construye sobre el panel actual. No es un sistema paralelo. El inventario sigue apagado hasta terminar la prueba.

### 5.1 Ficha del plato que se vende

Una ficha por plato, con una fila por cada forma de venderlo: formato, pack, promo 2x, proteína, extra, quita las verduras y canal (web, caja, salón). Cada fila dice qué gasta y el precio de esa opción. Una fila vacía se vende igual y no descuenta. No se muestra como error.

### 5.2 Descuento según esa ficha

- «350» son 350 g, no un kilo.
- Un pack descuenta las unidades del pack, no una receta genérica.
- Una promo 2x descuenta dos platos.
- Repetir un extra suma ese extra, no el plato entero.
- Quita las verduras se registra como la regla que el local defina. El recargo de $600 se mantiene.
- Si no hay regla, la venta sigue y no descuenta.
- El costo se muestra solo cuando es mayor que cero y no supera el precio de esa opción.

### 5.3 Bodega

Se mantienen comprar, contar, merma y producir una base. Se agrega el historial del insumo: qué venta lo sacó y qué anulación de mesa no lo devolvió. Un cobro de máquina sin plato queda como aviso, no como ajuste de stock.

### 5.4 Semana de comparación

Durante una semana el sistema compara, sin bloquear ventas, lo que anotaría la receta vieja y lo que dice la ficha nueva. Después de esa semana se empiezan a registrar los movimientos. Solo se bloquea la venta cuando falta un insumo que el local decidió contar.

La pantalla del módulo se muestra al final, cuando la ficha y la comparación ya están.

---

## 6. No incluye

- Encender el inventario antes de la ficha y de la semana de comparación.
- Cargar o contar el stock del día. Eso es operación del local.
- Volver la carta al modelo de una receta por producto.
- Quitar el recargo de $600 de «Quita las verduras».
- Apagar un producto de la web apenas el stock llegue a cero.
- Uber Eats ni el marketplace de PedidosYa.
- Cambiar la mantención mensual de la cotización 001-2026.

---

## 7. Cobro

| Ítem | Qué cubre | Cómo se cobra |
|---|---|---|
| **Reactivación del inventario en pausa** | Encender el módulo de la cotización 001-2026, tal como está. | Incluida en la mantención de $60.000 netos mensuales. No resuelve lo descrito en las secciones 3 y 4. |
| **Módulo de inventario según la carta actual** | Secciones 5.1 a 5.4. Pago único. | Fuera de la mantención. Se cobra como desarrollo nuevo, según la cotización 001-2026: lo que no está incluido se cotiza por separado. |

Encender el módulo viejo dejaría un 350 como kilo, duplicaría un plato al repetir un extra, ignoraría el recargo de quita las verduras, tomaría un pack de 10 como una receta y no vería un cobro de máquina que nunca se guardó. Corregir eso es desarrollo. No es un ajuste de pantalla ni la reactivación ya pagada en la mantención.

El valor de este desarrollo se acuerda sobre esta cotización. No forma parte de los $60.000 netos mensuales.

---

## 8. Entrega

1. El inventario sigue apagado.
2. Ficha de consumo por cada forma de vender el plato.
3. Descuento con las reglas de la sección 5.2.
4. Costo solo si está entre cero y el precio de la opción.
5. Una semana de comparación, sin bloquear ventas.
6. Registro de movimientos y bloqueo solo de los insumos que el local cuenta.
7. Recién ahí se muestra el módulo en el menú.

---

## 9. Condiciones

- Cotización válida 30 días.
- No reemplaza la cotización 001-2026 ni la mantención mensual.
- El inventario no se enciende durante la semana de comparación.
- La carga y el conteo de insumos son de cargo del local.
- El valor del desarrollo es un pago único, distinto de la mantención.

---

**DP Sistemas**
