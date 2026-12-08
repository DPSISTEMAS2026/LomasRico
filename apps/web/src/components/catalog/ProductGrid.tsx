'use client';

import { useState, useEffect, useMemo } from 'react';
import { ProductCard } from './ProductCard';
import { CevicheBuilderModal } from '../modals/CevicheBuilderModal';
import { Product } from '../../types';
import { useCart } from '../../context/CartContext';
import { PROTEINS, VEGGIES, categoryRole, MENU_ROLE_LABEL, webSectionKey, groupProductsByWebSection, filterModifiersForChannel, CLOUDINARY_CARD, cloudinaryTransform } from '@lomasrico/shared-types';
import { useTableSession } from '../../context/TableSessionContext';
import { API_URL } from '../../services/api';
import { resolveProductImage } from '../../lib/productImage';



import { ArrowLeft } from 'lucide-react';

function photosForIds(products: Product[], ids: Set<string>) {
    const urls: string[] = [];
    for (const product of products) {
        if (!ids.has(product.id)) continue;
        const resolved = resolveProductImage(product.imageUrl);
        if (resolved.isFallback) continue;
        const url = cloudinaryTransform(resolved.src, CLOUDINARY_CARD);
        if (url && url.length > 4 && !urls.includes(url)) urls.push(url);
        if (urls.length >= 8) break;
    }
    return urls;
}

function buildMenuSections(products: Product[]) {
    return groupProductsByWebSection(products).map((section) => {
        const ids = new Set(section.products.map((product) => product.id));
        return {
            id: section.id,
            name: section.name,
            count: section.products.length,
            photos: photosForIds(products, ids),
        };
    });
}

function CategoryMosaic({ photos }: { photos: string[] }) {
    const pics = photos.slice(0, 4);
    if (pics.length === 0) {
        return (
            <div className="absolute inset-0 bg-[#f2ece3] flex items-center justify-center">
                <img src="/assets/Logo Restaurante.png" alt="" className="h-16 w-16 object-contain opacity-30" />
            </div>
        );
    }

    const cell = (src: string, extra = '') => (
        <div key={src} className={`relative overflow-hidden bg-[#efe8dd] ${extra}`}>
            <img
                src={src}
                alt=""
                loading="lazy"
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover scale-100 transition-transform duration-500 ease-out group-hover:scale-110"
                onError={(e) => {
                    const img = e.currentTarget;
                    const used = Number(img.dataset.backup || '0');
                    const next = photos[4 + used];
                    if (next) {
                        img.dataset.backup = String(used + 1);
                        img.src = next;
                    } else if (!img.src.includes('Logo')) {
                        img.src = '/assets/Logo Restaurante.png';
                    }
                }}
            />
        </div>
    );

    if (pics.length === 1) {
        return <div className="absolute inset-0">{cell(pics[0], 'h-full w-full')}</div>;
    }
    if (pics.length === 2) {
        return <div className="absolute inset-0 grid grid-cols-2 gap-0.5 bg-white">{pics.map((src) => cell(src))}</div>;
    }
    if (pics.length === 3) {
        return (
            <div className="absolute inset-0 grid grid-cols-2 grid-rows-2 gap-0.5 bg-white">
                {cell(pics[0], 'row-span-2')}
                {cell(pics[1])}
                {cell(pics[2])}
            </div>
        );
    }
    return (
        <div className="absolute inset-0 grid grid-cols-2 grid-rows-2 gap-0.5 bg-white">
            {pics.map((src) => cell(src))}
        </div>
    );
}

function catalogHref(cat: string | null) {
    const url = new URL(window.location.href);
    if (cat) url.searchParams.set('cat', cat);
    else url.searchParams.delete('cat');
    return `${url.pathname}${url.search}${url.hash}`;
}

export const ProductGrid = () => {
    const { addToCart } = useCart();
    const { session: tableSession } = useTableSession();
    const [products, setProducts] = useState<Product[]>([]);
    const [loading, setLoading] = useState(true);
    const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
    const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [directAdded, setDirectAdded] = useState(false);
    const [availableProteins, setAvailableProteins] = useState<{ id: string; name: string }[]>([]);



    useEffect(() => {
        const fetchData = async () => {
            try {
                const prodResponse = await fetch(`${API_URL}/products/active?channel=web`);
                if (prodResponse.ok) {
                    const data = await prodResponse.json();
                    setProducts(Array.isArray(data) ? data : []);
                } else {
                    setProducts([]);
                }

                setAvailableProteins(PROTEINS);
            } catch (error) {
                console.warn('API error', error);
                setProducts([]);
                setAvailableProteins(PROTEINS);
            } finally {
                setLoading(false);
            }
        };
        fetchData();

        const interval = setInterval(async () => {
            if (document.hidden) return;
            try {
                const res = await fetch(`${API_URL}/products/active?channel=web`);
                if (res.ok) {
                    const data = await res.json();
                    if (Array.isArray(data) && data.length > 0) {
                        setProducts(data);
                    }
                }
            } catch { /* silently ignore polling errors */ }
        }, 5 * 60_000);

        return () => clearInterval(interval);
    }, []);

    const categories = useMemo(() => {
        const next = buildMenuSections(products);
        return next;
    }, [products]);

    useEffect(() => {
        const fromUrl = new URLSearchParams(window.location.search).get('cat');
        if (fromUrl) setSelectedCategory(fromUrl);
        const onPop = () => {
            const cat = new URLSearchParams(window.location.search).get('cat');
            setSelectedCategory(cat);
        };
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, []);

    const openCategory = (categoryId: string) => {
        history.pushState({ catalog: categoryId }, '', catalogHref(categoryId));
        setSelectedCategory(categoryId);
    };

    const backToCategories = () => {
        history.pushState({ catalog: null }, '', catalogHref(null));
        setSelectedCategory(null);
    };

    const handleAddClick = (product: Product) => {
        // Guard: no permitir agregar productos agotados
        if (product.available === false) return;

        const channel = tableSession ? 'salon' : 'web';
        const visibleMods = filterModifiersForChannel(product.modifiers, channel);
        const hasRealModifiers = visibleMods.some(m => m.options && m.options.length > 0);

        if (hasRealModifiers) {
            setDirectAdded(false);
            setSelectedProduct(product);
            setIsModalOpen(true);
        } else {
            addToCart({
                productId: product.id,
                variantId: 'default',
                name: product.name,
                price: Number(product.price),
                quantity: 1,
                modifiers: { selectedProteins: [], removedIngredients: [] },
                imageUrl: product.imageUrl,
                maxQuantity: product.maxQuantity
            });
            setDirectAdded(true);
            setSelectedProduct(product);
            setIsModalOpen(true);
        }
    };

    if (loading) return (
        <div id="catalog-root" className="relative pb-20 min-w-0">
            <div className="max-w-7xl mx-auto px-4 md:px-6 pt-6 md:pt-8">
                <div className="flex flex-col items-center mb-8 md:mb-10 gap-2.5">
                    <div className="h-3 w-36 rounded-full ui-skeleton" />
                    <div className="h-9 sm:h-11 w-56 sm:w-72 rounded-2xl ui-skeleton" />
                </div>
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                    {Array.from({ length: 8 }).map((_, i) => (
                        <div
                            key={i}
                            className="aspect-square rounded-[1.6rem] ui-skeleton border border-orange-950/[0.05] shadow-[0_6px_24px_rgba(28,25,23,0.04)]"
                        />
                    ))}
                </div>
            </div>
        </div>
    );

    if (products.length === 0) return (
        <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
            <p className="text-sm font-black uppercase tracking-widest text-slate-900">El menú se está cargando desde el local</p>
            <p className="mt-2 text-xs text-slate-900">Si esto no cambia, la API no está disponible.</p>
        </div>
    );

    const currentCat = categories.find((c) => c.id === selectedCategory);
    const displayProducts = currentCat
        ? products.filter((p) => webSectionKey(p.category) === currentCat.id)
        : [];

    return (
        <div id="catalog-root" className="relative pb-20 min-w-0">
            <div className="max-w-7xl mx-auto px-4 md:px-6 pt-6 md:pt-8">
                {selectedCategory ? (
                    <div className="flex items-center gap-3 mb-6 min-h-[48px] ui-step-forward" key={`head-${selectedCategory}`}>
                        <button
                            type="button"
                            onClick={backToCategories}
                            className="flex items-center justify-center h-11 w-11 rounded-2xl bg-white border border-stone-200/80 shadow-sm text-slate-700 hover:border-orange-300 hover:text-[#f2642e] active:scale-95 transition-all"
                            aria-label="Volver a categorías"
                        >
                            <ArrowLeft size={18} />
                        </button>
                        <div className="min-w-0">
                            <p className="text-[10px] font-black uppercase tracking-[0.25em] text-[#f2642e]">
                                Nuestro menú
                            </p>
                            <h2 className="text-2xl md:text-3xl font-[900] italic uppercase text-slate-900 truncate">
                                {currentCat?.name}
                            </h2>
                        </div>
                        {currentCat && (
                            <span className="ml-auto text-xs font-bold text-slate-900 uppercase tracking-widest bg-white border border-stone-200/80 px-3 py-1 rounded-full shadow-sm">
                                {displayProducts.length} opc.
                            </span>
                        )}
                        {tableSession && currentCat && (
                            <span className="hidden sm:inline text-[10px] font-black uppercase tracking-widest text-orange-400">
                                {MENU_ROLE_LABEL[categoryRole(currentCat.id)]}
                            </span>
                        )}
                    </div>
                ) : (
                    <div className="text-center mb-7 md:mb-10 ui-card-in">
                        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/80 border border-orange-950/[0.08] shadow-[0_2px_10px_rgba(28,25,23,0.04)] mb-2.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#f2642e]" />
                            <p className="text-[10px] sm:text-xs font-black uppercase tracking-[0.28em] text-[#f2642e]">
                                Elige una categoría
                            </p>
                        </div>
                        <h2 className="text-3xl sm:text-5xl md:text-6xl font-[900] italic uppercase text-slate-900 tracking-tight">
                            Nuestro menú
                        </h2>
                    </div>
                )}

                <div className="relative min-h-[28rem]">
                    <div className={`catalog-stage ${selectedCategory ? 'catalog-stage-out-left absolute inset-x-0 top-0' : 'catalog-stage-in'}`}>
                        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                            {categories.map((cat, idx) => (
                                <button
                                    key={cat.id}
                                    type="button"
                                    onClick={() => openCategory(cat.id)}
                                    style={{ '--stagger': `${Math.min(idx, 7) * 38}ms` } as React.CSSProperties}
                                    className="ui-card-in group relative aspect-square rounded-[1.6rem] overflow-hidden bg-white border border-white/80 shadow-[0_10px_28px_rgba(28,25,23,0.08)] text-center hover:-translate-y-1 hover:shadow-[0_18px_40px_rgba(242,100,46,0.24)] hover:ring-2 hover:ring-[#f2642e]/50 active:scale-[0.98] transition-all duration-300"
                                >
                                    <CategoryMosaic photos={cat.photos} />
                                    <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/35 to-black/20 transition-opacity duration-300 group-hover:opacity-80" />
                                    <div className="absolute inset-0 flex flex-col items-center justify-center px-3 transition-transform duration-300 group-hover:scale-105">
                                        <span className="w-full px-3 font-black uppercase text-center text-[clamp(1.05rem,4.2vw,1.7rem)] tracking-wide text-white leading-tight drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)]">
                                            {cat.name}
                                        </span>
                                        <span className="mt-2 px-2.5 py-0.5 rounded-full bg-black/30 backdrop-blur-[2px] text-[10px] sm:text-xs font-bold uppercase tracking-[0.18em] text-white/95">
                                            {cat.count} opc.
                                        </span>
                                    </div>
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className={`catalog-stage ${selectedCategory && currentCat ? 'catalog-stage-in' : 'catalog-stage-out-right absolute inset-x-0 top-0'}`}>
                        {currentCat && (
                            <div
                                key={currentCat.id}
                                className={`grid ${displayProducts.length === 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-2'} lg:grid-cols-3 xl:grid-cols-4 gap-x-3.5 gap-y-6 sm:gap-x-6 sm:gap-y-8`}
                            >
                                {displayProducts.map((product, idx) => (
                                    <ProductCard
                                        key={product.id}
                                        product={product}
                                        onAdd={handleAddClick}
                                        index={idx}
                                    />
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {selectedProduct && (
                <CevicheBuilderModal
                    isOpen={isModalOpen}
                    onClose={() => {
                        setIsModalOpen(false);
                        setDirectAdded(false);
                    }}
                    product={selectedProduct}
                    availableProteins={availableProteins}
                    availableVeggies={VEGGIES}
                    startInSuccess={directAdded}
                    onGoToCart={() => {
                        setIsModalOpen(false);
                        setDirectAdded(false);
                        window.dispatchEvent(new CustomEvent('open-checkout'));
                    }}
                />
            )}
        </div>
    );
};
