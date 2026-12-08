'use client';

import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ProductGrid } from '../components/catalog/ProductGrid';
import { BannerSection } from '../components/BannerSection';
import { useCart } from '../context/CartContext';
import { API_URL } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useTableSession } from '../context/TableSessionContext';
import CheckoutModal from '../components/modals/CheckoutModal';
import OrdersModal from '../components/modals/OrdersModal';
import AuthModal from '../components/modals/AuthModal';
import { ShoppingBag, User as UserIcon, LogIn } from 'lucide-react';

const Header = ({ onCartOpen, onOrdersOpen, onAuthOpen }: { onCartOpen: () => void, onOrdersOpen: () => void, onAuthOpen: () => void }) => {
  const { items } = useCart();
  const { user, isLoggedIn, logout } = useAuth();
  const { session, leaveTable } = useTableSession();

  return (
    <header className="bg-[#fffdf9]/85 backdrop-blur-md sticky top-0 z-50 border-b border-orange-950/[0.06] px-4 md:px-6 py-3 md:py-4">
      <div className="max-w-7xl mx-auto flex justify-between items-center">
        {/* Logo Section */}
        <div className="flex items-center gap-2 md:gap-4">
          <img src="/assets/Logo Restaurante.png" alt="LoMasRico Logo" className="h-[50px] w-[50px] md:h-[70px] md:w-[70px] object-contain drop-shadow-sm" />
          <div className="hidden sm:block">
            <h1 className="text-xl md:text-3xl font-[900] italic tracking-[-0.05em] uppercase leading-[0.7] text-slate-900">
              LO MÁS RICO
            </h1>
            <span className="text-[8px] md:text-[11px] font-black uppercase tracking-[0.3em] text-[#f2642e]">Premium Cevichería</span>
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2 md:gap-6">
          {session && (
            <div className="hidden sm:flex items-center gap-2">
              <button
                type="button"
                onClick={onCartOpen}
                className="flex flex-col items-end px-3 md:px-4 py-1.5 bg-orange-50 rounded-2xl border border-orange-100"
              >
                <p className="text-[8px] md:text-[9px] font-black uppercase text-orange-400 tracking-widest leading-none">Mesa {session.tableNumber}</p>
                <p className="text-xs md:text-sm font-black text-orange-900 leading-tight truncate max-w-[120px]">{session.name}</p>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (confirm(`¿Dejar de pedir como ${session.name}? La mesa sigue abierta hasta que cobren.`)) {
                    leaveTable();
                  }
                }}
                className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-[10px] font-black uppercase text-slate-900 hover:text-[#f2642e]"
              >
                Salir
              </button>
            </div>
          )}
          <div className="flex items-center gap-2 md:gap-4">
            {session ? (
              <div className="sm:hidden flex items-center gap-1">
                <button
                  type="button"
                  onClick={onCartOpen}
                  className="px-3 py-2 bg-orange-50 rounded-full border border-orange-100 text-[10px] font-black uppercase text-orange-900"
                >
                  Mesa {session.tableNumber}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (confirm(`¿Dejar de pedir como ${session.name}?`)) leaveTable();
                  }}
                  className="px-2 py-2 text-[10px] font-black uppercase text-slate-900"
                >
                  Salir
                </button>
              </div>
            ) : isLoggedIn ? (
              <div className="flex items-center gap-2 md:gap-4">
                {/* Loyalty Info - Hidden on mobile, shown on md+ */}
                <div className="hidden sm:flex flex-col items-end px-3 md:px-4 py-1.5 bg-orange-50 rounded-2xl border border-orange-100">
                  <p className="text-[8px] md:text-[9px] font-black uppercase text-orange-400 tracking-widest leading-none">Club Puntos</p>
                  <p className="text-xs md:text-sm font-black text-orange-900 leading-tight">{(user as any)?.loyaltyPoints?.toLocaleString('es-CL') || 0} pts</p>
                </div>

                <div className="flex items-center gap-2 md:gap-3">
                  <a href="/profile" className="flex items-center gap-2 md:gap-3 group bg-white p-1 md:pr-4 rounded-full border border-slate-100 hover:border-slate-900 transition-all shadow-sm">
                    <div className="w-8 h-8 md:w-9 md:h-9 rounded-full bg-slate-900 flex items-center justify-center overflow-hidden border-2 border-white shadow-sm">
                      {user?.avatarUrl ? <img src={user.avatarUrl} alt={user.name} /> : <><UserIcon size={14} className="text-white md:hidden" /><UserIcon size={18} className="text-white hidden md:block" /></>}
                    </div>
                    <div className="text-left hidden md:block">
                      <p className="text-[10px] font-black uppercase text-slate-900 leading-none truncate max-w-[80px]">{user?.name?.split(' ')[0]}</p>
                      <p className="text-[8px] font-bold uppercase text-slate-900 tracking-wider">Mi Perfil</p>
                    </div>
                  </a>

                  {/* Mobile Loyalty Badge - Tiny pill for mobile */}
                  <div className="sm:hidden flex items-center px-2 py-1 bg-orange-100 rounded-full border border-orange-200">
                    <span className="text-[9px] font-black text-orange-900">{(user as any)?.loyaltyPoints?.toLocaleString('es-CL') || 0}</span>
                  </div>

                  <div className="hidden md:flex gap-2">
                    <button
                      onClick={onOrdersOpen}
                      className="p-2.5 bg-slate-100 hover:bg-slate-900 text-slate-900 hover:text-white rounded-full transition-all group"
                      title="Mis Pedidos"
                    >
                      <ShoppingBag size={18} />
                    </button>

                    <button
                      onClick={logout}
                      className="p-2.5 bg-red-50 hover:bg-red-500 text-red-500 hover:text-white rounded-full transition-all"
                      title="Salir"
                    >
                      <LogIn size={18} />
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <button
                onClick={onAuthOpen}
                className="bg-slate-900 text-white px-4 md:px-6 py-2.5 md:py-3 rounded-full font-black uppercase text-[10px] md:text-xs tracking-widest hover:bg-black transition-all shadow-lg truncate max-w-[120px] md:max-w-none"
              >
                Ingresar
              </button>
            )}
          </div>

          <button
            onClick={onCartOpen}
            className="relative group p-1.5 md:p-2"
          >
            <div className="absolute -top-1 -right-1 bg-orange-600 text-white w-4 h-4 md:w-5 md:h-5 rounded-full text-[8px] md:text-[10px] font-black flex items-center justify-center shadow-lg group-hover:scale-110 transition-transform">
              {items.length}
            </div>
            <ShoppingBag className="text-slate-900 group-hover:text-orange-600 transition-colors h-6 w-6 md:h-7 md:w-7" strokeWidth={1.5} />
          </button>
        </div>
      </div>
    </header>
  );
};

function HomeContent() {
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [isOrdersOpen, setIsOrdersOpen] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const { total, clearCart } = useCart();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { session, ready, sessionEnd } = useTableSession();
  const mesa = searchParams.get('mesa');
  const wantsRegister = searchParams.get('registro') === '1';
  const { isLoggedIn, loading: authLoading } = useAuth();

  useEffect(() => {
    if (wantsRegister && !authLoading && !isLoggedIn) setIsAuthOpen(true);
  }, [wantsRegister, authLoading, isLoggedIn]);

  useEffect(() => {
    if (!ready) return;
    if (mesa && (!session || session.tableNumber !== mesa)) {
      router.replace(`/mesa/${mesa}`);
      return;
    }
    if (session) {
    }
  }, [ready, mesa, session, router]);

  useEffect(() => {
    const key = 'lr_pending_web_order';
    let stopped = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const id = sessionStorage.getItem(key);
      if (!id || stopped) return;
      tries += 1;
      try {
        const res = await fetch(`${API_URL}/sales/public/${encodeURIComponent(id)}/payment`, { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          const paid = data.paymentStatus === 'APPROVED' || ['CONFIRMED', 'PREPARING', 'COMPLETED'].includes(data.status);
          if (paid) {
            sessionStorage.removeItem(key);
            clearCart();
            window.location.replace(`/checkout/success?orderId=${encodeURIComponent(id)}&status=approved`);
            return;
          }
          if (data.status === 'CANCELLED') sessionStorage.removeItem(key);
        }
      } catch { /* el aviso de Mercado Pago puede tardar unos segundos */ }
      if (!stopped && tries < 8 && sessionStorage.getItem(key)) timer = setTimeout(tick, 2000);
    };
    const onShow = () => { tries = 0; void tick(); };
    void tick();
    window.addEventListener('pageshow', onShow);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('pageshow', onShow);
    };
  }, [clearCart]);

  useEffect(() => {
    (window as any).openAuthModal = () => setIsAuthOpen(true);

    const handleOpenCheckout = () => setIsCheckoutOpen(true);
    window.addEventListener('open-checkout', handleOpenCheckout);

    return () => {
      (window as any).openAuthModal = undefined;
      window.removeEventListener('open-checkout', handleOpenCheckout);
    };
  }, []);

  return (
    <div className="min-h-screen min-w-0 flex flex-col page-transition overflow-x-hidden">
      {sessionEnd && (
        <div className="bg-slate-900 text-white px-4 py-3 text-center text-sm font-bold">
          {sessionEnd.reason === 'PAID'
            ? `La cuenta de ${sessionEnd.name || 'este comensal'} ya fue cobrada. Puedes escanear de nuevo si siguen en la mesa.`
            : sessionEnd.reason === 'REPLACED'
            ? `${sessionEnd.name || 'Ese comensal'} está pidiendo en otro celular.`
            : 'Ya no estás sentado en esa mesa.'}
        </div>
      )}
      <Header
        onCartOpen={() => setIsCheckoutOpen(true)}
        onOrdersOpen={() => setIsOrdersOpen(true)}
        onAuthOpen={() => setIsAuthOpen(true)}
      />

      <main className="flex-grow catalog-surface">
        {/* === SECCIÓN DE BANNERS === */}
        <BannerSection />

        <ProductGrid />
      </main>

      {/* Footer */}
      <footer className="bg-[#f4eee5] border-t border-orange-950/[0.07] py-10 px-6">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row justify-between items-center gap-8">
          <div className="flex items-center gap-3">
            <img src="/assets/Logo Restaurante.png" alt="Logo" className="h-10 w-10" />
            <span className="font-black italic text-sm tracking-tighter text-slate-900">LO MÁS RICO &copy; 2026</span>
          </div>
          <div className="flex flex-wrap justify-center gap-6 md:gap-8 text-[10px] font-black uppercase tracking-[0.2em] text-slate-900">
            <a href="/legal/terms" className="hover:text-orange-600 transition-colors">Terminos</a>
            <a href="/legal/privacy" className="hover:text-orange-600 transition-colors">Privacidad</a>
            <a href="#" className="hover:text-orange-600 transition-colors">Soporte</a>
          </div>
        </div>
      </footer>

      <CheckoutModal
        isOpen={isCheckoutOpen}
        onClose={() => setIsCheckoutOpen(false)}
        total={total}
      />

      <OrdersModal
        isOpen={isOrdersOpen}
        onClose={() => setIsOrdersOpen(false)}
      />

      <AuthModal
        isOpen={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        initialMode={wantsRegister ? 'REGISTER' : 'LOGIN'}
      />
    </div>
  );
}

export default function Home() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#faf6f0]" />}>
      <HomeContent />
    </Suspense>
  );
}
