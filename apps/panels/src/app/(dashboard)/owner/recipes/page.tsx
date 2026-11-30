'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function LegacyRecipesRedirect() {
    const router = useRouter();
    useEffect(() => {
        router.replace('/owner/inventory');
    }, [router]);
    return null;
}
