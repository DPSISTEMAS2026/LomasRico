'use client';

import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { CLOUDINARY_IMAGE, cloudinaryTransform } from '@lomasrico/shared-types';
import { API_URL } from '../services/api';

/** v=5: mismo tamaño en píxeles, JPEG más liviano. El navegador pide una sola por vez. */
const V = '5';

interface BannerSlide {
  id: string;
  alt: string;
  desktop: string;
  mobile: string;
  code?: string | null;
  hasCoupon?: boolean;
}

const DEFAULT_SLIDES: BannerSlide[] = [
  {
    id: 'acevichado',
    alt: 'Acevichado Lo Más Rico — ¡Un roll lleno de sabor!',
    desktop: `/assets/banners/acevichado-desktop.jpg?v=${V}`,
    mobile: `/assets/banners/acevichado-mobile.jpg?v=${V}`,
  },
  {
    id: 'ceviche',
    alt: 'Ceviche Tradicional — ¡Frescura que se disfruta!',
    desktop: `/assets/banners/ceviche-desktop.jpg?v=${V}`,
    mobile: `/assets/banners/ceviche-mobile.jpg?v=${V}`,
  },
  {
    id: 'gohan',
    alt: '¡Elige tu Gohan! — Tu próximo antojo está aquí',
    desktop: `/assets/banners/gohan-desktop.jpg?v=${V}`,
    mobile: `/assets/banners/gohan-mobile.jpg?v=${V}`,
  },
];

const INTERVAL_MS = 5000;

export function BannerSection() {
  const [slides, setSlides] = useState<BannerSlide[]>(DEFAULT_SLIDES);
  const [index, setIndex] = useState(0);
  const [prevSlide, setPrevSlide] = useState<BannerSlide | null>(null);
  const [paused, setPaused] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`${API_URL}/promotions/active-banners`, { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (!active || !Array.isArray(data)) return;
        const mapped: BannerSlide[] = data
          .filter((b: any) => b?.desktopUrl || b?.mobileUrl)
          .map((b: any) => {
            const rawDesktop = String(b.desktopUrl || b.mobileUrl);
            const rawMobile = String(b.mobileUrl || b.desktopUrl);
            return {
              id: String(b.id),
              alt: String(b.title || 'Promoción Lo Más Rico'),
              desktop: cloudinaryTransform(rawDesktop, CLOUDINARY_IMAGE),
              mobile: cloudinaryTransform(rawMobile, CLOUDINARY_IMAGE),
              code: b.code || null,
              hasCoupon: Boolean(b.hasCoupon && b.code),
            };
          });
        if (mapped.length > 0) {
          setSlides(mapped);
          setIndex(0);
        }
      })
      .catch(() => {
        // Fallback silencioso a los slides estáticos por defecto
      });
    return () => {
      active = false;
    };
  }, []);

  const safeIndex = slides.length > 0 ? index % slides.length : 0;
  const slide = slides[safeIndex] || DEFAULT_SLIDES[0];

  const goToSlide = (nextIdx: number) => {
    setPrevSlide(slide);
    setIndex(nextIdx);
  };

  useEffect(() => {
    if (paused || slides.length < 2) return;
    const timer = window.setInterval(() => {
      setIndex((i) => {
        const curr = slides[i % slides.length];
        if (curr) setPrevSlide(curr);
        return (i + 1) % slides.length;
      });
    }, INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [paused, slides]);

  useEffect(() => {
    if (slides.length < 2) return;
    const next = slides[(safeIndex + 1) % slides.length];
    const desktop = window.matchMedia('(min-width: 768px)').matches;
    const img = new Image();
    img.src = desktop ? next.desktop : next.mobile;
  }, [safeIndex, slides]);

  const copyCoupon = async (code: string) => {
    try {
      await navigator.clipboard?.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode((curr) => (curr === code ? null : curr)), 2000);
    } catch {}
  };

  return (
    <div
      className="w-full relative"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      {/* Crossfade real: mantiene el slide anterior debajo mientras entra el nuevo sin flash en blanco */}
      <div className="w-full aspect-[3/2] md:aspect-[3/1] overflow-hidden bg-[#f5ece0] relative border-b border-orange-950/[0.07]">
        {prevSlide && prevSlide.id !== slide.id && (
          <picture key={`prev-${prevSlide.id}`} aria-hidden="true">
            <source media="(min-width: 768px)" srcSet={prevSlide.desktop} />
            <img
              src={prevSlide.mobile}
              alt=""
              width={1536}
              height={1024}
              decoding="async"
              className="absolute inset-0 w-full h-full object-cover object-center"
            />
          </picture>
        )}
        <picture key={slide.id}>
          <source media="(min-width: 768px)" srcSet={slide.desktop} />
          <img
            src={slide.mobile}
            alt={slide.alt}
            width={1536}
            height={1024}
            decoding="async"
            fetchPriority="high"
            className="absolute inset-0 w-full h-full object-cover object-center ui-banner-in"
          />
        </picture>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/25 to-transparent" />
      </div>

      {slide.hasCoupon && slide.code && (
        <button
          type="button"
          onClick={() => copyCoupon(slide.code!)}
          className="absolute bottom-2.5 right-3 z-10 bg-slate-900/75 hover:bg-slate-900 backdrop-blur-md text-white px-2.5 py-1 rounded-full text-[9px] sm:text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 shadow-md transition-colors"
        >
          {copiedCode === slide.code ? (
            <>
              <Check size={11} className="text-emerald-400" />
              <span>Copiado: {slide.code}</span>
            </>
          ) : (
            <>
              <Copy size={11} />
              <span>Cupón: {slide.code}</span>
            </>
          )}
        </button>
      )}

      {slides.length > 1 && (
        <div className="absolute bottom-3 left-0 right-0 flex justify-center gap-2 z-10 pointer-events-none">
          {slides.map((s, i) => (
            <button
              key={s.id}
              type="button"
              aria-label={`Banner ${i + 1}: ${s.alt}`}
              aria-current={i === safeIndex}
              onClick={() => goToSlide(i)}
              className={`h-2 rounded-full transition-all duration-300 pointer-events-auto ${
                i === safeIndex ? 'w-6 bg-[#f2642e]' : 'w-2 bg-white/80 hover:bg-white'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
