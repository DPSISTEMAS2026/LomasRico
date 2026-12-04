import React, { forwardRef } from 'react';
import { type CartItem } from '../../types';
import { formatModifierPrintLines, packChoiceFromModifiers, saleLineTitle } from '@lomasrico/shared-types';

export type BoletaGuest = {
    name: string;
    items: CartItem[];
    total?: number;
};

interface BoletaProps {
    mode: 'guest' | 'table' | 'pos';
    tableNumber?: number | string;
    saleCode?: string;
    guests: BoletaGuest[];
    waiter?: string;
    tipPercent?: number;
    /** Monto ya calculado (caja: sobre el consumo, sin despacho). Si no va, se calcula con tipPercent. */
    tipAmount?: number;
    date?: Date;
    /** Título libre (ej. Retiro / POS). Si no va, se arma según mode. */
    heading?: string;
    paymentLabel?: string;
}

const clp = (n: number) => `$${Math.round(n).toLocaleString('es-CL')}`;

function modifierLines(item: CartItem): string[] {
    return formatModifierPrintLines(item.modifiers as any);
}

const guestTotal = (g: BoletaGuest) => g.total ?? g.items.reduce((s, i) => s + i.price * i.quantity, 0);

const rule = (style: 'solid' | 'dashed' = 'dashed', weight = 1): React.CSSProperties => ({
    borderTop: `${weight}px ${style} #000`,
    margin: '8px 0',
});

const rowStyle = (extra?: React.CSSProperties): React.CSSProperties => ({
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: 6,
    ...extra,
});

export const BoletaPrinter = forwardRef<HTMLDivElement, BoletaProps>(({
    mode, tableNumber, saleCode, guests, waiter, tipPercent = 0, tipAmount, date = new Date(), heading, paymentLabel,
}, ref) => {
    const pct = Number(tipPercent) || 0;
    const time = date.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    const day = date.toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const subtotal = guests.reduce((s, g) => s + guestTotal(g), 0);
    const tip = tipAmount != null ? Math.round(tipAmount) : pct > 0 ? Math.round((subtotal * pct) / 100) : 0;
    const showGuestHeaders = mode === 'table' && guests.length > 1;
    const isPos = mode === 'pos';
    const title = heading
        || (mode === 'table'
            ? `Mesa ${tableNumber ?? ''}`
            : isPos
                ? (guests[0]?.name || 'Retiro · POS')
                : `${guests[0]?.name || 'Comensal'} · Mesa ${tableNumber ?? ''}`);

    return (
        <div
            ref={ref}
            style={{
                width: '48mm',
                maxWidth: '48mm',
                color: '#000',
                background: '#fff',
                fontFamily: 'Arial, Helvetica, sans-serif',
                fontSize: '11px',
                lineHeight: 1.3,
                padding: '2mm 2mm 18mm',
                boxSizing: 'border-box',
                wordBreak: 'break-word',
                overflowWrap: 'anywhere',
            }}
        >
            <style>{`
                @page { size: 58mm auto; margin: 0; }
                @media print {
                    html, body { margin: 0 !important; padding: 0 !important; width: 48mm !important; max-width: 48mm !important; }
                }
            `}</style>

            <div style={{ textAlign: 'center' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                    src="/assets/products/LOGO SVG.svg"
                    alt="Lo Más Rico"
                    style={{ height: '22mm', width: 'auto', filter: 'brightness(0)', display: 'inline-block' }}
                />
                <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: 2, marginTop: 4 }}>CEVICHERÍA</div>
            </div>

            <div style={rule('solid', 2)} />

            <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: 15, fontWeight: 900, textTransform: 'uppercase' }}>{title}</div>
                <div style={{ fontSize: 10, marginTop: 2 }}>
                    {day} · {time}{saleCode ? ` · ${saleCode}` : ''}
                </div>
                {waiter && <div style={{ fontSize: 10 }}>Te atendió {waiter}</div>}
                {paymentLabel && <div style={{ fontSize: 10, marginTop: 2 }}>Pago: {paymentLabel}</div>}
            </div>

            <div style={rule('solid', 2)} />

            {guests.map((g, gi) => (
                <div key={gi} style={{ marginBottom: showGuestHeaders ? 6 : 0 }}>
                    {showGuestHeaders && (
                        <div style={rowStyle({
                            fontSize: 12, fontWeight: 900, textTransform: 'uppercase',
                            borderBottom: '1px solid #000', paddingBottom: 2, marginBottom: 4, marginTop: gi ? 8 : 0,
                        })}>
                            <span style={{ minWidth: 0, flex: 1 }}>{g.name}</span>
                            <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{clp(guestTotal(g))}</span>
                        </div>
                    )}
                    {g.items.map((item, ii) => {
                        const lines = modifierLines(item);
                        return (
                            <div key={ii} style={{ padding: '3px 0' }}>
                                <div style={rowStyle({ fontWeight: 700 })}>
                                    <span style={{ minWidth: 0, flex: 1 }}>{packChoiceFromModifiers(item.modifiers) ? saleLineTitle(item.name, item.quantity, item.modifiers) : `${item.quantity} × ${item.name}`}</span>
                                    <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{clp(item.price * item.quantity)}</span>
                                </div>
                                {lines.map((line, li) => (
                                    <div key={li} style={{ paddingLeft: 10, fontSize: 10 }}>· {line}</div>
                                ))}
                            </div>
                        );
                    })}
                </div>
            ))}

            <div style={rule('dashed')} />

            <div style={rowStyle()}>
                <span>Consumo</span>
                <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{clp(subtotal)}</span>
            </div>
            {tip > 0 && (
                <div style={rowStyle()}>
                    <span>Propina{pct > 0 ? ` (${pct}%)` : ''}</span>
                    <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{clp(tip)}</span>
                </div>
            )}

            <div style={rule('solid', 2)} />

            <div style={rowStyle({ fontSize: 16, fontWeight: 900 })}>
                <span>TOTAL</span>
                <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{clp(subtotal + tip)}</span>
            </div>
            {tip > 0 && (
                <div style={rowStyle({ fontSize: 10, marginTop: 2 })}>
                    <span>Sin propina</span>
                    <span style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{clp(subtotal)}</span>
                </div>
            )}

            <div style={rule('solid', 2)} />

            <div style={{ textAlign: 'center', marginTop: 8 }}>
                <div style={{ fontSize: 14, fontWeight: 900 }}>¡Gracias por venir!</div>
                <div style={{ fontSize: 11, marginTop: 4 }}>
                    {isPos ? (
                        <>Te esperamos pronto con más limón y ají.</>
                    ) : (
                        <>
                            Fue un gusto tenerte en nuestra mesa.
                            <br />
                            Te esperamos pronto con más limón y ají.
                        </>
                    )}
                </div>
                <div style={{ fontSize: 11, fontWeight: 700, marginTop: 6 }}>@cevichelomasrico</div>
                <div style={{ fontSize: 9, marginTop: 8 }}>
                    {isPos
                        ? `${tip > 0 ? 'La propina es voluntaria · ' : ''}Documento interno · no es boleta SII`
                        : 'La propina es voluntaria · Documento no válido como boleta'}
                </div>
            </div>
            <div style={{ height: '12mm' }} aria-hidden="true" />
        </div>
    );
});

BoletaPrinter.displayName = 'BoletaPrinter';
