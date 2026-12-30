const esc = (value: unknown) => String(value ?? '').replace(/[<>&"]/g, '');
const money = (n: unknown) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;

function logo() {
    return process.env.BREVO_LOGO_URL
        || 'https://xnwbrdnorjafwwyfhysx.supabase.co/storage/v1/object/public/assets/logo-email.png';
}

function detail(item: any) {
    const names: string[] = [];
    const groups = item?.modifiers?.dynamicSelections;
    if (Array.isArray(groups)) {
        for (const group of groups) {
            for (const option of group?.selectedOptions || []) {
                const name = String(option?.name || '').trim();
                if (name && !/^unidad$/i.test(name)) names.push(name);
            }
        }
    }
    const product = item?.sellingProduct?.name || 'Producto';
    return names.length ? `${product} · ${names.join(', ')}` : product;
}

function rows(sale: any) {
    return (sale.items || []).map((item: any) => `
<tr>
  <td style="padding:8px 0;font-size:14px;color:#0f172a;">${item.quantity}× ${esc(detail(item))}</td>
  <td style="padding:8px 0;font-size:14px;color:#0f172a;text-align:right;white-space:nowrap;">${money(Number(item.priceUnit) * item.quantity)}</td>
</tr>`).join('');
}

function shell(body: string) {
    return `<!DOCTYPE html><html lang="es"><body style="margin:0;padding:32px 12px;background:#ffffff;font-family:Arial,Helvetica,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table width="480" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:24px;border:1px solid #e5e7eb;">
<tr><td style="padding:32px;color:#0f172a;">
<img src="${logo()}" width="72" alt="Lo Más Rico" style="display:block;margin:0 auto 16px auto;" />
${body}
<p style="margin:20px 0 0 0;font-size:13px;color:#334155;">Cevichería Lo Más Rico · Concepción</p>
</td></tr></table></td></tr></table></body></html>`;
}

function formatApartment(raw: unknown): string {
    const apt = String(raw || '').trim();
    if (!apt) return '';
    return /^(depto|dpto|dept|of\.?|oficina|piso|torre)\b/i.test(apt) ? apt : `Depto ${apt}`;
}

function formatScheduledEs(iso: unknown): string {
    if (!iso) return '';
    const d = new Date(String(iso));
    if (Number.isNaN(d.getTime())) return '';
    const weekday = d.toLocaleDateString('es-CL', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'America/Santiago' });
    const time = d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Santiago' });
    return `${weekday} a las ${time}`;
}

export function orderConfirmationHtml(sale: any, name?: string) {
    const shipping = sale.shippingData || {};
    const apt = formatApartment(shipping.apartment);
    const addressLine = [shipping.address, apt].filter(Boolean).join(' · ');
    const delivery = sale.fulfillmentType === 'DELIVERY'
        ? `Despacho a ${esc(addressLine)}${Number(shipping.cost) > 0 ? ` (${money(shipping.cost)})` : ''}`
        : 'Retiro en el local';
    const scheduledText = formatScheduledEs(shipping.scheduledFor);
    const statusLine = scheduledText
        ? `Recibimos el pago. Tu pedido quedó <strong>programado para el ${esc(scheduledText)}</strong>.`
        : 'Recibimos el pago y ya está en cocina.';
    const discountAmount = Math.round(Number(sale.discount) || 0);
    const isPointsDiscount = String(sale.discountReason || '').startsWith('PUNTOS:');
    const loyaltyEarn = Math.max(0, Math.floor(Number(shipping.loyalty?.earn) || 0));
    const discountLine = discountAmount > 0
        ? `<p style="margin:0 0 8px 0;font-size:14px;color:#ea580c;font-weight:700;">${isPointsDiscount ? `Canje Club Puntos: -${money(discountAmount)}` : `Descuento: -${money(discountAmount)}`}</p>`
        : '';
    const pointsLine = loyaltyEarn > 0
        ? `<p style="margin:8px 0 0 0;font-size:13px;color:#c2410c;font-weight:700;">Club Puntos: sumaste +${loyaltyEarn.toLocaleString('es-CL')} pts con este pedido.</p>`
        : '';
    return shell(`
<p style="margin:0 0 8px 0;font-size:15px;">Hola${name ? `, ${esc(name)}` : ''}:</p>
<p style="margin:0 0 8px 0;font-size:15px;">Tu pedido <strong>${esc(sale.code)}</strong> está confirmado.</p>
<p style="margin:0 0 20px 0;font-size:15px;">${statusLine}</p>
<table width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb;margin-bottom:16px;">${rows(sale)}</table>
${discountLine}
<p style="margin:0 0 8px 0;font-size:14px;">${delivery}</p>
<p style="margin:0;font-size:18px;font-weight:900;">Total pagado: ${money(sale.total)}</p>
${pointsLine}`);
}

export function orderOnTheWayHtml(
    sale: any,
    name?: string,
    opts?: { shareLink?: string | null; confirmationCode?: string | null; pin?: string | null },
) {
    const shipping = sale.shippingData || {};
    const shareLink = opts?.shareLink || shipping.pedidosYa?.shareLink || null;
    const confirmationCode = opts?.confirmationCode || shipping.pedidosYa?.confirmationCode || null;
    const pin = opts?.pin || shipping.pedidosYa?.pin || null;

    const pinBox = pin
        ? `<div style="margin:16px 0;padding:14px 16px;background:#fff7ed;border:1px solid #fdba74;border-radius:14px;text-align:center;">
  <p style="margin:0 0 4px 0;font-size:12px;color:#9a3412;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;">PIN de entrega para el repartidor</p>
  <p style="margin:0;font-size:28px;font-weight:900;letter-spacing:0.25em;color:#0f172a;">${esc(pin)}</p>
</div>`
        : '';

    const trackBtn = shareLink
        ? `<p style="margin:16px 0;"><a href="${esc(shareLink)}" style="display:inline-block;padding:12px 20px;background:#f2642e;color:#ffffff;text-decoration:none;font-weight:800;border-radius:12px;font-size:14px;">Ver repartidor en el mapa</a></p>`
        : '';

    const codeNote = confirmationCode
        ? `<p style="margin:6px 0 0 0;font-size:12px;color:#64748b;">Código de envío PedidosYa: <strong>${esc(confirmationCode)}</strong></p>`
        : '';

    return shell(`
<p style="margin:0 0 8px 0;font-size:15px;">Hola${name ? `, ${esc(name)}` : ''}:</p>
<p style="margin:0 0 20px 0;font-size:15px;">Vamos en camino con tu pedido <strong>${esc(sale.code)}</strong>.</p>
${pinBox}
${trackBtn}
<table width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e5e7eb;border-bottom:1px solid #e5e7eb;margin-bottom:16px;">${rows(sale)}</table>
<p style="margin:0 0 8px 0;font-size:14px;">Despacho a ${esc(shipping.address || 'tu dirección')}</p>
<p style="margin:0;font-size:15px;">Atento a tu celular: el repartidor se estará comunicando.</p>
${codeNote}`);
}

export function orderDeliveryPinHtml(sale: any, name: string | undefined, pin: string, shareLink?: string | null) {
    const trackBtn = shareLink
        ? `<p style="margin:16px 0 0 0;"><a href="${esc(shareLink)}" style="display:inline-block;padding:12px 20px;background:#f2642e;color:#ffffff;text-decoration:none;font-weight:800;border-radius:12px;font-size:14px;">Seguir repartidor en vivo</a></p>`
        : '';
    return shell(`
<p style="margin:0 0 8px 0;font-size:15px;">Hola${name ? `, ${esc(name)}` : ''}:</p>
<p style="margin:0 0 14px 0;font-size:15px;">El repartidor ya está asignado para tu pedido <strong>${esc(sale.code)}</strong>. Al momento de recibirlo, indícale este PIN de seguridad:</p>
<div style="margin:16px 0;padding:16px;background:#fff7ed;border:1px solid #fdba74;border-radius:14px;text-align:center;">
  <p style="margin:0 0 4px 0;font-size:12px;color:#9a3412;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;">PIN de entrega</p>
  <p style="margin:0;font-size:32px;font-weight:900;letter-spacing:0.25em;color:#0f172a;">${esc(pin)}</p>
</div>
${trackBtn}`);
}
