'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { META_PIXEL_ID, marketingAllowed, trackMeta } from '../../lib/metaPixel';

export default function MetaPixel() {
    const pathname = usePathname();

    useEffect(() => {
        if (!META_PIXEL_ID) return;
        const send = () => {
            if (marketingAllowed()) trackMeta('PageView');
        };
        send();
        window.addEventListener('lomasrico-cookie-consent-updated', send);
        return () => window.removeEventListener('lomasrico-cookie-consent-updated', send);
    }, [pathname]);

    return null;
}
