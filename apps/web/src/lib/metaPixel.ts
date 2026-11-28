export const META_PIXEL_ID = (process.env.NEXT_PUBLIC_META_PIXEL_ID || '1018290659594974').trim();

const CONSENT_KEY = 'lomasrico-cookie-consent';

type Fbq = {
    (...args: unknown[]): void;
    callMethod?: (...args: unknown[]) => void;
    queue: unknown[];
    loaded: boolean;
    version: string;
    push: Fbq;
};

declare global {
    interface Window {
        fbq?: Fbq;
        _fbq?: Fbq;
    }
}

export function marketingAllowed(): boolean {
    if (typeof window === 'undefined') return false;
    try {
        const raw = localStorage.getItem(CONSENT_KEY);
        if (!raw) return false;
        return JSON.parse(raw).marketing === true;
    } catch {
        return false;
    }
}

function installPixel() {
    if (!META_PIXEL_ID || window.fbq) return;
    const n = function (...args: unknown[]) {
        if (n.callMethod) n.callMethod(...args);
        else n.queue.push(args);
    } as Fbq;
    n.queue = [];
    n.loaded = true;
    n.version = '2.0';
    n.push = n;
    window.fbq = n;
    if (!window._fbq) window._fbq = n;
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(script);
    window.fbq('init', META_PIXEL_ID);
}

export function trackMeta(
    event: string,
    params?: Record<string, unknown>,
    onceKey?: string,
) {
    if (!META_PIXEL_ID || !marketingAllowed()) return;
    if (onceKey) {
        try {
            const key = `lr_meta_once_${onceKey}`;
            if (sessionStorage.getItem(key)) return;
            sessionStorage.setItem(key, '1');
        } catch {
            return;
        }
    }
    installPixel();
    window.fbq?.('track', event, params);
}

export function rememberPurchase(payload: {
    orderId: string;
    value: number;
    contents: { id: string; quantity: number; item_price: number }[];
}) {
    try {
        sessionStorage.setItem('lr_meta_purchase', JSON.stringify({ ...payload, currency: 'CLP' }));
    } catch { /* navegador privado */ }
}

export function consumePurchase(orderId?: string | null) {
    try {
        const raw = sessionStorage.getItem('lr_meta_purchase');
        if (!raw) return null;
        const data = JSON.parse(raw) as { orderId?: string; value?: number; currency?: string; contents?: unknown[] };
        if (orderId && data.orderId && data.orderId !== orderId) return null;
        sessionStorage.removeItem('lr_meta_purchase');
        return data;
    } catch {
        return null;
    }
}
