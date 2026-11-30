# -*- coding: utf-8 -*-
"""Cotización 002-2026. Mismo diseño que generar-cotizacion-pdf.py."""
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import mm
from reportlab.lib.colors import HexColor, white
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.enums import TA_JUSTIFY, TA_CENTER
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle,
    HRFlowable, KeepTogether,
)
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "docs" / "COTIZACION-002-INVENTARIO.pdf"

ORANGE = HexColor("#f2642e")
BROWN = HexColor("#5a2b11")
DARK = HexColor("#1e293b")
MUTED = HexColor("#475569")
LINE = HexColor("#e2e8f0")
BG = HexColor("#fff7ed")
ROW = HexColor("#f8fafc")
CONTENT = 180 * mm


def header_footer(canvas, doc):
    canvas.saveState()
    w, h = letter
    canvas.setFillColor(ORANGE)
    canvas.rect(0, h - 8, w, 8, fill=1, stroke=0)
    canvas.rect(0, 0, w, 18, fill=1, stroke=0)
    canvas.setFillColor(white)
    canvas.setFont("Helvetica", 7)
    canvas.drawString(18 * mm, 6, "DP Sistemas  ·  Cotización N° 002-2026")
    canvas.drawRightString(w - 18 * mm, 6, f"Página {doc.page}")
    canvas.restoreState()


def p(text, style):
    return Paragraph(text, style)


def bullets(items, styles):
    flow = []
    for item in items:
        flow.append(p(f"•  {item}", styles["body"]))
        flow.append(Spacer(1, 2))
    return flow


def section_title(n, title, styles):
    return KeepTogether([
        Spacer(1, 8),
        p(f"{n}.  {title}", styles["h"]),
        HRFlowable(width="100%", thickness=1, color=ORANGE, spaceAfter=8, spaceBefore=2),
    ])


def make_table(data, col_widths, header=True):
    t = Table(data, colWidths=col_widths, hAlign="LEFT")
    cmds = [
        ("FONTNAME", (0, 0), (-1, -1), "Helvetica"),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("TEXTCOLOR", (0, 0), (-1, -1), DARK),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("GRID", (0, 0), (-1, -1), 0.4, LINE),
        ("ROWBACKGROUNDS", (0, 1 if header else 0), (-1, -1), [white, ROW]),
    ]
    if header:
        cmds += [
            ("BACKGROUND", (0, 0), (-1, 0), ORANGE),
            ("TEXTCOLOR", (0, 0), (-1, 0), white),
            ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
            ("VALIGN", (0, 0), (-1, 0), "MIDDLE"),
        ]
    t.setStyle(TableStyle(cmds))
    return t


def build():
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle(
        name="brand", fontName="Helvetica-Bold", fontSize=18, textColor=ORANGE,
        leading=22, spaceAfter=2,
    ))
    styles.add(ParagraphStyle(
        name="subtitle", fontName="Helvetica", fontSize=9, textColor=MUTED, leading=12, spaceAfter=10,
    ))
    styles.add(ParagraphStyle(
        name="h", fontName="Helvetica-Bold", fontSize=11, textColor=BROWN, leading=14,
    ))
    styles.add(ParagraphStyle(
        name="hsec", fontName="Helvetica-Bold", fontSize=9.5, textColor=DARK, leading=13,
        spaceBefore=8, spaceAfter=4,
    ))
    styles.add(ParagraphStyle(
        name="body", fontName="Helvetica", fontSize=9, textColor=DARK, leading=12.5, alignment=TA_JUSTIFY,
        spaceAfter=3,
    ))
    styles.add(ParagraphStyle(
        name="small", fontName="Helvetica", fontSize=8, textColor=MUTED, leading=11,
    ))
    styles.add(ParagraphStyle(
        name="cell", fontName="Helvetica", fontSize=7.5, textColor=DARK, leading=10,
    ))
    styles.add(ParagraphStyle(
        name="cellb", fontName="Helvetica-Bold", fontSize=7.5, textColor=DARK, leading=10,
    ))
    styles.add(ParagraphStyle(
        name="cellh", fontName="Helvetica-Bold", fontSize=7.5, textColor=white, leading=10,
    ))
    styles.add(ParagraphStyle(
        name="footbrand", fontName="Helvetica-Bold", fontSize=10, textColor=ORANGE, alignment=TA_CENTER,
        spaceBefore=14,
    ))

    doc = SimpleDocTemplate(
        str(OUT),
        pagesize=letter,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=16 * mm,
        bottomMargin=16 * mm,
        title="Cotización 002-2026 — Inventario Lo Más Rico",
        author="DP Sistemas",
        subject="Módulo de inventario según la carta y la operación actual",
    )

    story = []
    story.append(p("LO MÁS RICO", styles["brand"]))
    story.append(p(
        "Cotización de desarrollo  ·  Módulo de inventario según la carta actual",
        styles["subtitle"],
    ))

    meta = [
        [p("<b>N°</b>", styles["cell"]), p("002-2026", styles["cell"]),
         p("<b>Fecha</b>", styles["cell"]), p("23 de noviembre de 2026", styles["cell"])],
        [p("<b>Validez</b>", styles["cell"]), p("30 días", styles["cell"]),
         p("<b>Proveedor</b>", styles["cell"]), p("DP Sistemas", styles["cell"])],
        [p("<b>Cliente</b>", styles["cell"]), p("Lo Más Rico — Oscar Villarroel", styles["cell"]),
         p("<b>Referencia</b>", styles["cell"]), p("Cotización 001-2026, 17 de septiembre de 2026", styles["cell"])],
        [p("<b>Objeto</b>", styles["cell"]),
         p("Módulo de inventario según la carta y la operación actual del local. No es la reactivación incluida en la mantención.", styles["cell"]),
         "", ""],
    ]
    mt = Table(meta, colWidths=[28 * mm, 62 * mm, 28 * mm, 62 * mm])
    mt.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (0, -1), BG),
        ("BACKGROUND", (2, 0), (2, -2), BG),
        ("SPAN", (1, 3), (3, 3)),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("GRID", (0, 0), (-1, -1), 0.4, LINE),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("BACKGROUND", (0, 3), (0, 3), BG),
    ]))
    story.append(mt)
    story.append(Spacer(1, 8))

    story.append(section_title("1", "Relación con la cotización anterior", styles))
    story.append(p(
        "La cotización 001-2026 adaptó el sistema al salón, la caja, la cocina, el para llevar y la tienda online. "
        "En esa cotización el inventario quedó en pausa. La reactivación —encender el módulo que ya existía— "
        "quedó incluida en la mantención mensual, cuando el local pudiera mantenerlo al día.",
        styles["body"],
    ))
    story.append(p(
        "Esa reactivación no es este trabajo. El módulo en pausa calcula el consumo con las reglas de una receta por producto. "
        "La carta y la venta de hoy no usan esa forma. Encenderlo descontaría mal y, en algunos platos, puede cortar la venta.",
        styles["body"],
    ))
    story.append(p(
        "Este documento cotiza un módulo nuevo, aparte de la mantención. La carga diaria de stock sigue siendo operación del local, "
        "como ya decía la cotización 001-2026.",
        styles["body"],
    ))

    story.append(section_title("2", "Situación actual del local", styles))
    story.append(p(
        "El local vende por salón, caja, cocina, QR de mesa y tienda online. El inventario está apagado en el menú y no mueve stock. "
        "El sistema igual arma una lista de insumos con las reglas viejas y la guarda en la venta. Esa lista no se usa para descontar. "
        "Si se usara hoy, no coincidiría con el plato que se cobró.",
        styles["body"],
    ))
    story.append(p(
        "La pantalla que existe es una bodega: comprar, contar, merma y producir una base. La otra pantalla es una receta por producto, "
        "con un peso en kilos y un simulador de ceviche de 250 g a 1 kg. No muestra el plato como se vende.",
        styles["body"],
    ))

    story.append(section_title("3", "Modificadores: venta actual e inventario en pausa", styles))
    story.append(p(
        "El inventario no lee los roles actuales (tamaño, receta, salsa, sabor, quitar verduras, cantidad, sugerencia). "
        "Sigue leyendo el nombre del grupo y un número con unidad.",
        styles["body"],
    ))
    story.append(Spacer(1, 4))

    c = styles["cell"]
    cb = styles["cellb"]
    ch = styles["cellh"]
    rows = [[
        p("Modificador", ch),
        p("Cómo se vende ahora", ch),
        p("Qué anota el inventario actual", ch),
    ]]
    data = [
        ("Formato",
         "La opción se llama «350» o «250», sin unidad. «1 kg» sí trae unidad. El cliente ve el total de esa opción.",
         "Solo reconoce un número seguido de g, kg, ml, cc o l. «350» no cuenta. Si ninguna opción trae unidad, anota el kilo de la receta. Si otra opción trae gramos, se queda con el número más alto."),
        ("Proteína",
         "El grupo se llama Proteínas. Se eligen una a tres. Repetir una opción puede subir la cantidad de toda la línea.",
         "Parte los gramos con la tabla del ceviche (en 1 kg: 360 g; 180 y 180 si son iguales; 240 y 120 si hay premium). El nombre repetido entra una sola vez. Si la cantidad queda en 2, duplica el plato. Si el nombre no existe y el plato tiene receta, la venta se corta. «Camarón mango» puede calzar con «Camarón»."),
        ("Quita las verduras",
         "Recargo de $600. El grupo se llama «Quita las verduras».",
         "Busca «quitar», «remover» o «sin ». «Quita» no entra. No saca verdura y no pasa peso a la proteína. Las verduras de la receta se anotan completas."),
        ("Salsa y sabor",
         "Son opciones del plato. No cambian el gramaje.",
         "No tienen regla. Si la opción tiene receta propia, puede reemplazar la del plato y partirla como ceviche. Si está amarrada a un insumo, suma una unidad."),
        ("Pack, promo 2x y cantidad",
         "El pack y el 2x cobran el precio de esa opción. La cantidad de la comanda es la cantidad de la línea.",
         "No lee el rol Cantidad ni el precio final. Si la cantidad queda en 1, anota una receta. Si queda en 2, duplica salmón, base y verdura."),
        ("Extras y limonada",
         "En la web van en un paso del plato. En caja, QR y salón se venden como otro producto.",
         "Un grupo con la palabra «extra» anota 30 en la unidad del insumo. Si está en kilos, la nota queda en 30 kilos. La limonada no entra. En caja, si ese producto no tiene receta, no anota nada."),
        ("Agrandar",
         "En web y caja es un botón al cierre, que cambia el formato. En QR y salón no se ofrece. El grupo viejo ya no se pregunta.",
         "Solo se entera si el nombre del formato nuevo trae g o kg."),
    ]
    for title, now, old in data:
        rows.append([p(f"<b>{title}</b>", cb), p(now, c), p(old, c)])
    story.append(make_table(rows, [32 * mm, 74 * mm, 74 * mm]))

    story.append(section_title("4", "Otros cambios desde la reapertura", styles))
    story.append(p(
        "La reapertura de esta base es el 17 de octubre de 2026. Estos cambios no están en la cotización 001-2026 "
        "y el inventario en pausa no los entiende.",
        styles["body"],
    ))
    story.extend(bullets([
        "<b>Repetir una opción</b> (18 de octubre). Puede subir la cantidad del plato. El inventario multiplica toda la receta, no solo el extra.",
        "<b>Platos solo de caja</b> (21 de octubre). Un producto oculto en la web se cobra igual. Si no tiene receta, no descuenta nada.",
        "<b>Máquina antes de la venta</b> (21 de octubre). El débito y el crédito se cobran y la venta se guarda después. Si se cierra la página, hay dinero y no hay plato. El 23 de noviembre el cobro de $37.600 se recuperó como venta 1208, sin lista de insumos.",
        "<b>Web y caja en momentos distintos.</b> La web descontaría al aprobar el pago, aunque falte stock. La caja rechazaría la venta antes de cobrar.",
        "<b>Aviso doble de Mercado Pago</b> (21 de octubre). El descuento queda en el primer aviso. El segundo no vuelve a descontar. Hay que conservar esa protección.",
        "<b>Propina y despacho</b> (18 y 23 de octubre). No son insumos. La propina quedó fuera del total. El envío a veces va dentro y a veces en cero. El margen usa el precio de la opción, no el total del ticket.",
        "<b>Anular una tanda de mesa</b> (28 de octubre). Saca esos platos y borra la lista. No devuelve stock. El módulo viejo solo devuelve insumos al anular la venta entera.",
        "<b>Cantidad del pack</b> (28 y 30 de octubre). La cantidad impresa es packs o unidades. El inventario además escala por gramos. Las dos cosas juntas multiplican de más.",
    ], styles))
    story.append(p(
        "Alarmas de cocina, correos, fotos, horarios y el botón de PedidosYa no cambian el consumo de insumos.",
        styles["body"],
    ))

    story.append(section_title("5", "Alcance del módulo nuevo", styles))
    story.append(p(
        "Se construye sobre el panel actual. No es un sistema paralelo. El inventario sigue apagado hasta terminar la prueba.",
        styles["body"],
    ))
    story.append(p("5.1  Ficha del plato que se vende", styles["hsec"]))
    story.append(p(
        "Una ficha por plato, con una fila por cada forma de venderlo: formato, pack, promo 2x, proteína, extra, "
        "quita las verduras y canal (web, caja, salón). Cada fila dice qué gasta y el precio de esa opción. "
        "Una fila vacía se vende igual y no descuenta. No se muestra como error.",
        styles["body"],
    ))
    story.append(p("5.2  Descuento según esa ficha", styles["hsec"]))
    story.extend(bullets([
        "«350» son 350 g, no un kilo.",
        "Un pack descuenta las unidades del pack. Una promo 2x descuenta dos platos.",
        "Repetir un extra suma ese extra, no el plato entero.",
        "Quita las verduras se registra como la regla que el local defina. El recargo de $600 se mantiene.",
        "Si no hay regla, la venta sigue y no descuenta.",
        "El costo se muestra solo cuando es mayor que cero y no supera el precio de esa opción.",
    ], styles))
    story.append(p("5.3  Bodega", styles["hsec"]))
    story.append(p(
        "Se mantienen comprar, contar, merma y producir una base. Se agrega el historial del insumo: qué venta lo sacó "
        "y qué anulación de mesa no lo devolvió. Un cobro de máquina sin plato queda como aviso, no como ajuste de stock.",
        styles["body"],
    ))
    story.append(p("5.4  Semana de comparación", styles["hsec"]))
    story.append(p(
        "Durante una semana el sistema compara, sin bloquear ventas, lo que anotaría la receta vieja y lo que dice la ficha nueva. "
        "Después se registran los movimientos. Solo se bloquea la venta cuando falta un insumo que el local decidió contar. "
        "La pantalla del módulo se muestra al final.",
        styles["body"],
    ))

    story.append(section_title("6", "No incluye", styles))
    story.extend(bullets([
        "Encender el inventario antes de la ficha y de la semana de comparación.",
        "Cargar o contar el stock del día. Eso es operación del local.",
        "Volver la carta al modelo de una receta por producto.",
        "Quitar el recargo de $600 de «Quita las verduras».",
        "Apagar un producto de la web apenas el stock llegue a cero.",
        "Uber Eats ni el marketplace de PedidosYa.",
        "Cambiar la mantención mensual de la cotización 001-2026.",
    ], styles))

    story.append(section_title("7", "Cobro", styles))
    story.append(make_table(
        [
            [p("Ítem", ch), p("Qué cubre", ch), p("Cómo se cobra", ch)],
            [p("<b>Reactivación del inventario en pausa</b>", cb),
             p("Encender el módulo de la cotización 001-2026, tal como está.", c),
             p("Incluida en la mantención de $60.000 netos mensuales. No resuelve las secciones 3 y 4.", c)],
            [p("<b>Módulo según la carta actual</b>", cb),
             p("Secciones 5.1 a 5.4. Pago único.", c),
             p("Fuera de la mantención. Desarrollo nuevo: lo no incluido en la 001-2026 se cotiza por separado.", c)],
        ],
        [48 * mm, 66 * mm, 66 * mm],
    ))
    story.append(Spacer(1, 6))
    story.append(p(
        "Encender el módulo viejo dejaría un 350 como kilo, duplicaría un plato al repetir un extra, ignoraría el recargo de quita las verduras, "
        "tomaría un pack de 10 como una receta y no vería un cobro de máquina que nunca se guardó. Corregir eso es desarrollo. "
        "No es un ajuste de pantalla ni la reactivación ya incluida en la mantención.",
        styles["body"],
    ))
    story.append(p(
        "El valor de este desarrollo se acuerda sobre esta cotización. No forma parte de los $60.000 netos mensuales.",
        styles["body"],
    ))

    story.append(section_title("8", "Entrega", styles))
    story.extend(bullets([
        "El inventario sigue apagado.",
        "Ficha de consumo por cada forma de vender el plato.",
        "Descuento con las reglas de la sección 5.2.",
        "Costo solo si está entre cero y el precio de la opción.",
        "Una semana de comparación, sin bloquear ventas.",
        "Registro de movimientos y bloqueo solo de los insumos que el local cuenta.",
        "Recién ahí se muestra el módulo en el menú.",
    ], styles))

    story.append(section_title("9", "Condiciones", styles))
    story.extend(bullets([
        "Cotización válida 30 días.",
        "No reemplaza la cotización 001-2026 ni la mantención mensual.",
        "El inventario no se enciende durante la semana de comparación.",
        "La carga y el conteo de insumos son de cargo del local.",
        "El valor del desarrollo es un pago único, distinto de la mantención.",
    ], styles))

    story.append(p("DP Sistemas", styles["footbrand"]))
    doc.build(story, onFirstPage=header_footer, onLaterPages=header_footer)
    print(OUT)


if __name__ == "__main__":
    build()
