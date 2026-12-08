'use client';

import { useEffect, useRef, useState } from 'react';
import { Product } from '../../types';
import { CLOUDINARY_CARD, cloudinaryTransform, productDisplayPrice } from '@lomasrico/shared-types';
import { Plus, AlertTriangle } from 'lucide-react';
import { FALLBACK_PRODUCT_IMAGE, resolveProductImage } from '../../lib/productImage';

interface ProductCardProps {
    product: Product;
    onAdd: (product: Product) => void;
    index?: number;
}

export const ProductCard = ({ product, onAdd, index = 0 }: ProductCardProps) => {
    const imgInfo = resolveProductImage(product.imageUrl);
    const displayImage = imgInfo.isFallback ? imgInfo.src : cloudinaryTransform(imgInfo.src, CLOUDINARY_CARD);
    const { price: displayPrice, isStartingFrom } = productDisplayPrice(product);
    const isOutOfStock = product.available === false;
    const isLowStock = product.available !== false && product.maxQuantity != null && product.maxQuantity > 0 && product.maxQuantity <= 5;

    const hasVideo = !isOutOfStock && !!product.hoverVideoUrl;
    const videoSrc = product.hoverVideoUrl || '';
    
    const videoRef = useRef<HTMLVideoElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);
    const descRef = useRef<HTMLParagraphElement>(null);
    const [imgLoaded, setImgLoaded] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [clamped, setClamped] = useState(false);

    useEffect(() => {
        if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
            setImgLoaded(true);
        }
    }, [displayImage]);

    useEffect(() => {
        const el = descRef.current;
        if (!el || expanded) return;
        const check = () => setClamped(el.scrollHeight > el.clientHeight + 1);
        check();
        const observer = new ResizeObserver(check);
        observer.observe(el);
        return () => observer.disconnect();
    }, [product.description, expanded]);

    const handleMouseEnter = () => {
        if (hasVideo && videoRef.current) {
            videoRef.current.currentTime = 0;
            videoRef.current.play().catch(e => console.log('Video play failed', e));
        }
    };

    const handleMouseLeave = () => {
        if (hasVideo && videoRef.current) {
            videoRef.current.pause();
            videoRef.current.currentTime = 0;
        }
    };

    return (
        <div
            style={{ '--stagger': `${Math.min(index, 7) * 35}ms` } as React.CSSProperties}
            className={`ui-card-in bg-white rounded-[2rem] sm:rounded-[2.4rem] overflow-hidden shadow-[0_8px_28px_rgba(28,25,23,0.06)] transition-all duration-300 group border flex flex-col h-full
                ${isOutOfStock
                    ? 'border-stone-200 opacity-60 grayscale-[30%] cursor-not-allowed'
                    : 'border-stone-200/70 hover:border-orange-200 hover:-translate-y-0.5 hover:shadow-[0_18px_40px_rgba(28,25,23,0.1)]'
                }`}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
        >
            {/* Image Container - Focused on Product */}
            <div className="relative aspect-square overflow-hidden bg-[#f3ede4]">
                <img
                    ref={imgRef}
                    src={displayImage}
                    alt={product.name}
                    loading="lazy"
                    decoding="async"
                    onLoad={() => setImgLoaded(true)}
                    className={`${imgInfo.isFallback
                        ? 'w-full h-full object-contain p-8 opacity-25'
                        : `w-full h-full object-cover transition-[transform,opacity] duration-500 ease-out ${imgLoaded ? 'opacity-100' : 'opacity-0'} ${isOutOfStock ? '' : 'group-hover:scale-105'} ${hasVideo ? 'group-hover:opacity-0' : ''}`}`}
                    onError={(e) => {
                        const target = e.target as HTMLImageElement;
                        if (!target.src.includes('Logo')) {
                            target.src = FALLBACK_PRODUCT_IMAGE;
                            target.className = 'w-full h-full object-contain p-8 opacity-20';
                        }
                        setImgLoaded(true);
                    }}
                />

                {/* Video Overlay on Hover */}
                {hasVideo && (
                    <video
                        ref={videoRef}
                        src={videoSrc}
                        className="absolute inset-0 w-full h-full object-cover opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none"
                        preload="none"
                        muted
                        loop
                        playsInline
                    />
                )}

                {/* Hot Tag for Promos */}
                {product.category === 'PROMOS' && !isOutOfStock && (
                    <div className="absolute top-6 left-6 bg-[#f2642e] text-white text-[10px] font-black px-4 py-1.5 rounded-full uppercase tracking-[0.2em] shadow-xl shadow-orange-500/30">
                        PROMO
                    </div>
                )}

                {/* AGOTADO Overlay */}
                {isOutOfStock && (
                    <div className="absolute inset-0 bg-slate-900/40 flex items-center justify-center backdrop-blur-[1px]">
                        <div className="bg-white/95 backdrop-blur-xl px-6 py-3 rounded-2xl shadow-2xl border border-slate-200 flex items-center gap-2.5 ui-pop">
                            <AlertTriangle size={16} className="text-red-500" strokeWidth={3} />
                            <span className="text-sm font-black uppercase italic tracking-[0.15em] text-slate-800">Agotado</span>
                        </div>
                    </div>
                )}

                {/* Low Stock Badge */}
                {isLowStock && (
                    <div className="absolute top-6 right-6 bg-amber-500 text-white text-[9px] font-black px-3 py-1.5 rounded-full uppercase tracking-[0.15em] shadow-lg shadow-amber-500/30 animate-pulse">
                        ¡Últim{product.maxQuantity === 1 ? 'o' : 'os'} {product.maxQuantity}!
                    </div>
                )}
            </div>

            {/* Content Area */}
            <div className="p-4 sm:p-6 flex flex-col flex-grow bg-white text-center">
                <div className="flex-grow">
                    <h3 className={`font-black text-xl italic tracking-tighter uppercase leading-[0.9] mb-2.5 transition-colors
                        ${isOutOfStock ? 'text-slate-400' : 'text-slate-900 group-hover:text-[#f2642e]'}`}>
                        {product.name}
                    </h3>

                    <p
                        ref={descRef}
                        className={`text-slate-900 text-xs font-semibold leading-relaxed whitespace-pre-line ${expanded ? '' : 'line-clamp-3'} ${clamped || expanded ? 'mb-2' : 'mb-6'}`}
                    >
                        {product.description}
                    </p>
                    {(clamped || expanded) && (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                setExpanded((v) => !v);
                            }}
                            className="mb-4 text-[10px] font-black uppercase tracking-widest text-[#f2642e] hover:underline"
                        >
                            {expanded ? 'Ver menos' : 'Ver más'}
                        </button>
                    )}
                </div>

                <div className="mt-auto pt-6 border-t border-slate-50">
                    <div className="flex flex-col gap-4 items-center">
                        {displayPrice > 0 && (
                        <div className="flex flex-col gap-0.5 items-center">
                            <span className="text-[8px] font-black uppercase tracking-widest text-[#f2642e]">
                                {isStartingFrom ? 'Desde' : 'Precio unitario'}
                            </span>
                            <div className="flex items-baseline gap-0.5 justify-center">
                                <span className={`text-sm font-black ${isOutOfStock ? 'text-slate-300' : 'text-[#f2642e]'}`}>$</span>
                                <span className={`text-3xl font-[950] tracking-tighter leading-none ${isOutOfStock ? 'text-slate-300' : 'text-[#f2642e]'}`}>
                                    {displayPrice.toLocaleString('es-CL')}
                                </span>
                            </div>
                        </div>
                        )}

                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                if (!isOutOfStock) onAdd(product);
                            }}
                            disabled={isOutOfStock}
                            className={`w-full h-12 rounded-2xl font-black uppercase italic text-[11px] tracking-[0.2em] transition-all duration-300 shadow-xl active:scale-95 flex items-center justify-center gap-2
                                ${isOutOfStock
                                    ? 'bg-slate-200 text-slate-400 cursor-not-allowed shadow-none'
                                    : 'bg-slate-900 text-white shadow-slate-100 hover:bg-[#f2642e]'
                                }`}
                        >
                            {isOutOfStock ? (
                                <>
                                    <AlertTriangle size={14} strokeWidth={3} />
                                    NO DISPONIBLE
                                </>
                            ) : (
                                <>
                                    <Plus size={16} strokeWidth={4} />
                                    AGREGAR
                                </>
                            )}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};
