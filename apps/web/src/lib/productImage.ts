export const FALLBACK_PRODUCT_IMAGE = '/assets/Logo Restaurante.png';

/**
 * Archivos locales reales empaquetados en apps/web/public/assets/.
 * Evita pedir /assets/*.png inexistentes que disparan 404 en la función SSR de Netlify.
 */
const KNOWN_LOCAL_ASSETS = new Set<string>([
    "/assets/2 Bowl's LoMASRico.png",
    '/assets/2 Bowls LoMASRico.png',
    '/assets/Agua mineral Puyehue.png',
    '/assets/AMOR AMOR.png',
    '/assets/Apanados LoMASRico.png',
    '/assets/apanados_1741356227lLR4y0.png',
    '/assets/BANNER VERANO.png',
    '/assets/bannerceviche_1741146109LpxLw3.png',
    '/assets/Cevichada.png',
    '/assets/cevichada2_1741356366jaw9JA.png',
    '/assets/ceviche ( sin verduras ) 350 g arma a tu gusto.jpg',
    '/assets/ceviche ( sin verduras ) 500k arma a tu gusto.jpg',
    '/assets/Ceviche + Pisco Sour.png',
    '/assets/Ceviche LoMASRico 1KG.jpg',
    '/assets/ceviche loMASrico 500g elige hasta 3 proteinas.jpg',
    '/assets/Ceviche LoMASRico 500g.jpg',
    '/assets/Ceviche LoMASRico 750g.jpg',
    '/assets/Ceviche LoMASRico.jpg',
    '/assets/Ceviche Peruano 500g.jpeg',
    '/assets/Ceviche Tropical Mango.jpg',
    '/assets/Ceviche Tropical.jpg',
    '/assets/Ceviche Veg.jpg',
    '/assets/ceviche1_1741118003IFGUm1.jpg',
    '/assets/ceviche4_1741117982sUxw6c.jpg',
    '/assets/ceviche_2_1741124570sArc03.jpg',
    '/assets/ceviche_3_1741125213M4QmYL.jpg',
    '/assets/ceviche_mango_1766514480amrYAF.jpg',
    '/assets/ceviche_mango_1766514621JNdZKU.jpg',
    '/assets/Coca Cola 591cc.jpg',
    '/assets/Coca Cola Zero 591cc.png',
    '/assets/Crudo de Atún.jpeg',
    '/assets/Crudo de Salmón.jpeg',
    '/assets/De Miedo.png',
    '/assets/Degustación LoMASRico.png',
    '/assets/Degustación Mixta.png',
    '/assets/Dúo Gourmet.png',
    '/assets/Empanada Camarón Queso.jpg',
    '/assets/Empanada Macha Queso.jpg',
    '/assets/Empanada Marisco.jpg',
    '/assets/Empanada Queso.jpg',
    '/assets/Handroll de Pollo.jpg',
    '/assets/HandRoll Salmón.jpeg',
    '/assets/handroll_17413562803XcHYC.jpeg',
    '/assets/Kem Piña 350cc.jpeg',
    '/assets/Leche de Tigre.jpg',
    '/assets/Limon Soda 350cc.png',
    '/assets/Limonada Clásica.jpg',
    '/assets/Logo Restaurante.png',
    '/assets/MEGA PROMO.png',
    '/assets/Mix Empanadas.jpg',
    '/assets/Monster 475cc.png',
    '/assets/Pancitos con Ajo.jpg',
    '/assets/pancitos_ajo_1747254433rVBVk6.jpg',
    '/assets/pancitos_con_ajo_1769009002829.jpg',
    '/assets/pancitos_con_ajo_1769009002829_1769009037886.jpg',
    '/assets/Papas a la Crema.jpg',
    '/assets/Papas Fritas LoMASRico.png',
    '/assets/Peruano 750g.jpg',
    '/assets/peruano_lomasrico_1746715767G2anZ4.jpeg',
    '/assets/PROMO 1.png',
    '/assets/PROMO 2.png',
    '/assets/PROMO 3.png',
    '/assets/Promo Express.png',
    '/assets/Sopaipillas 10 uni.jpg',
]);

export function resolveProductImage(url?: string | null): { src: string; isFallback: boolean } {
    const clean = String(url || '').trim();
    if (!clean) return { src: FALLBACK_PRODUCT_IMAGE, isFallback: true };
    if (/^(https?:|data:|blob:)/i.test(clean)) return { src: clean, isFallback: false };
    if (clean.startsWith('/assets/')) {
        let decoded = clean;
        try {
            decoded = decodeURIComponent(clean);
        } catch {
            // mantener original
        }
        if (KNOWN_LOCAL_ASSETS.has(clean) || KNOWN_LOCAL_ASSETS.has(decoded)) {
            return { src: clean, isFallback: clean === FALLBACK_PRODUCT_IMAGE };
        }
        return { src: FALLBACK_PRODUCT_IMAGE, isFallback: true };
    }
    return { src: clean, isFallback: false };
}
