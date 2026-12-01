'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, RefreshCcw, Store, Power, Clock, Truck } from 'lucide-react';
import { authFetch } from '../../../../services/authFetch';
import { API_URL } from '../../../../services/api';
import { WEB_DELIVERY_PAUSED_MESSAGE } from '@lomasrico/shared-types';

type DayScheduleSlot = {
  day: number;
  label: string;
  short: string;
  enabled: boolean;
  opensAt: string;
  closesAt: string;
};

const DEFAULT_DAYS: DayScheduleSlot[] = [
  { day: 1, label: 'Lunes', short: 'Lun', enabled: true, opensAt: '14:30', closesAt: '21:00' },
  { day: 2, label: 'Martes', short: 'Mar', enabled: true, opensAt: '14:30', closesAt: '21:00' },
  { day: 3, label: 'Miércoles', short: 'Mié', enabled: true, opensAt: '14:30', closesAt: '21:00' },
  { day: 4, label: 'Jueves', short: 'Jue', enabled: true, opensAt: '11:30', closesAt: '22:00' },
  { day: 5, label: 'Viernes', short: 'Vie', enabled: true, opensAt: '11:30', closesAt: '22:00' },
  { day: 6, label: 'Sábado', short: 'Sáb', enabled: true, opensAt: '11:30', closesAt: '22:00' },
  { day: 0, label: 'Domingo', short: 'Dom', enabled: true, opensAt: '11:30', closesAt: '22:00' },
];

type StoreAdmin = {
  webOrdersEnabled: boolean;
  webDeliveryEnabled: boolean;
  webHours: string | null;
  updatedAt: string | null;
  status: {
    open: boolean;
    closedToday?: boolean;
    opensAt: string;
    closesAt: string;
    todayLabel?: string;
    ordersEnabled: boolean;
    deliveryEnabled?: boolean;
    envKillSwitch: boolean;
    schedule: { label: string; opensAt: string; closesAt: string; closed?: boolean }[];
    days?: DayScheduleSlot[];
  };
};

export default function StoreSettingsPage() {
  const [data, setData] = useState<StoreAdmin | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedMsg, setSavedMsg] = useState('');
  const [days, setDays] = useState<DayScheduleSlot[]>(DEFAULT_DAYS);
  const [useCustomHours, setUseCustomHours] = useState(false);

  const syncFromResponse = (json: StoreAdmin) => {
    setData(json);
    const serverDays = Array.isArray(json.status?.days) && json.status.days.length === 7
      ? json.status.days
      : DEFAULT_DAYS;
    setDays(serverDays);
    setUseCustomHours(Boolean(json.webHours && json.webHours.trim().length > 0));
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await authFetch(`${API_URL}/store/settings`);
      if (!res.ok) throw new Error('No se pudo cargar la configuración');
      const json = (await res.json()) as StoreAdmin;
      syncFromResponse(json);
    } catch (e: any) {
      setError(e.message || 'Error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patch = async (body: {
    webOrdersEnabled?: boolean;
    webDeliveryEnabled?: boolean;
    webHours?: string | null;
    scheduleDays?: { day: number; enabled: boolean; opensAt: string; closesAt: string }[];
  }, successText?: string) => {
    setSaving(true);
    setError('');
    setSavedMsg('');
    try {
      const res = await authFetch(`${API_URL}/store/settings`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.message || 'No se pudo guardar');
      }
      const json = (await res.json()) as StoreAdmin;
      syncFromResponse(json);
      if (successText) setSavedMsg(successText);
    } catch (e: any) {
      setError(e.message || 'Error al guardar');
    } finally {
      setSaving(false);
    }
  };

  const updateDay = (dayNum: number, changes: Partial<DayScheduleSlot>) => {
    setDays((prev) => prev.map((d) => (d.day === dayNum ? { ...d, ...changes } : d)));
  };

  const copyToAllDays = (source: DayScheduleSlot) => {
    setDays((prev) => prev.map((d) => ({ ...d, enabled: source.enabled, opensAt: source.opensAt, closesAt: source.closesAt })));
  };

  if (loading && !data) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh]">
        <RefreshCcw className="animate-spin text-orange-500 mb-4" size={40} />
        <p className="font-black uppercase italic text-slate-800">Cargando tienda web...</p>
      </div>
    );
  }

  const enabled = data?.webOrdersEnabled !== false;
  const deliveryOn = data?.webDeliveryEnabled !== false;
  const accepting = !!data?.status?.ordersEnabled && !!data?.status?.open;

  return (
    <div className="w-full space-y-4 md:space-y-6 pb-8">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 pl-12 lg:pl-0">
          <h1 className="text-2xl sm:text-3xl md:text-4xl font-black italic uppercase tracking-tighter text-slate-900 flex items-center gap-2.5">
            <Store className="text-orange-500 shrink-0" /> Tienda web
          </h1>
          <p className="text-[10px] sm:text-xs font-black uppercase tracking-widest text-slate-800 mt-1.5">
            Pedidos, delivery y horario
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="p-3 rounded-xl bg-white border border-slate-100 text-slate-800 hover:text-orange-500 shrink-0"
          title="Actualizar"
        >
          <RefreshCcw size={18} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-100 text-red-600 rounded-2xl px-4 py-3 text-sm font-bold">
          {error}
        </div>
      )}

      {savedMsg && (
        <div className="bg-green-50 border border-green-100 text-green-700 rounded-2xl px-4 py-3 text-sm font-bold">
          {savedMsg}
        </div>
      )}

      {data?.status?.envKillSwitch && (
        <div className="bg-amber-50 border border-amber-100 text-amber-800 rounded-2xl px-4 py-3 text-sm font-bold">
          La variable de entorno WEB_ORDERS_ENABLED=false está activa en el servidor. El panel no puede reabrir hasta quitar ese bloqueo en Render.
        </div>
      )}

      <div className={`rounded-3xl border p-5 sm:p-6 ${accepting ? 'bg-green-50 border-green-100' : 'bg-red-50 border-red-100'}`}>
        <p className="text-[10px] font-black uppercase tracking-widest text-slate-800 mb-1">Estado ahora</p>
        <p className={`text-xl sm:text-2xl font-black italic uppercase tracking-tighter ${accepting ? 'text-green-700' : 'text-red-600'}`}>
          {accepting ? 'Recibiendo pedidos web' : 'Web cerrada / fuera de horario'}
        </p>
        <p className="text-xs sm:text-sm font-bold text-slate-800 mt-2">
          {data?.status.closedToday || !data?.status.opensAt
            ? `Hoy${data?.status.todayLabel ? ` (${data.status.todayLabel})` : ''}: Cerrado`
            : `Hoy${data?.status.todayLabel ? ` (${data.status.todayLabel})` : ''}: ${data?.status.opensAt} – ${data?.status.closesAt}`}
          {enabled ? '' : ' · Pedidos apagados'}
          {deliveryOn ? '' : ' · Sin delivery'}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 md:gap-6 items-stretch">
        <section className="bg-white rounded-3xl border border-slate-100 p-5 sm:p-6 flex flex-col gap-4 h-full">
          <div className="flex items-start gap-3">
            <Power className={enabled ? 'text-green-600 shrink-0' : 'text-red-500 shrink-0'} size={22} />
            <div className="min-w-0">
              <h2 className="font-black uppercase italic tracking-tighter text-slate-900 text-lg sm:text-xl">Pedidos web</h2>
              <p className="text-xs font-bold text-slate-800 mt-1">
                Cierra la tienda completa. La caja, el salón y el QR siguen.
              </p>
            </div>
          </div>
          <p className="text-xs sm:text-sm font-bold text-slate-900 bg-slate-50 rounded-2xl p-4 leading-snug flex-1 flex items-center">
            Al cerrar, la tienda avisa que no estamos atendiendo pedidos online.
          </p>
          <button
            type="button"
            disabled={saving || data?.status?.envKillSwitch}
            onClick={() => void patch({ webOrdersEnabled: !enabled })}
            className={`mt-auto w-full py-4 rounded-2xl font-black uppercase italic tracking-tight text-white text-base transition-all active:scale-[0.98] disabled:opacity-60 ${
              enabled ? 'bg-red-500 hover:bg-red-600' : 'bg-green-600 hover:bg-green-700'
            }`}
          >
            {saving ? (
              <span className="inline-flex items-center gap-2 justify-center"><Loader2 className="animate-spin" size={18} /> Guardando</span>
            ) : enabled ? (
              'Cerrar pedidos web'
            ) : (
              'Reabrir pedidos web'
            )}
          </button>
        </section>

        <section className="bg-white rounded-3xl border border-slate-100 p-5 sm:p-6 flex flex-col gap-4 h-full">
          <div className="flex items-start gap-3">
            <Truck className={deliveryOn ? 'text-orange-500 shrink-0' : 'text-slate-400 shrink-0'} size={22} />
            <div className="min-w-0">
              <h2 className="font-black uppercase italic tracking-tighter text-slate-900 text-lg sm:text-xl">Delivery</h2>
              <p className="text-xs font-bold text-slate-800 mt-1">
                Quita el envío a domicilio. El cliente puede retirar en el local.
              </p>
            </div>
          </div>
          <p className="text-xs sm:text-sm font-bold text-slate-900 bg-slate-50 rounded-2xl p-4 leading-snug flex-1 flex items-center">
            {WEB_DELIVERY_PAUSED_MESSAGE}
          </p>
          <button
            type="button"
            disabled={saving}
            onClick={() => void patch({ webDeliveryEnabled: !deliveryOn })}
            className={`mt-auto w-full py-4 rounded-2xl font-black uppercase italic tracking-tight text-white text-base transition-all active:scale-[0.98] disabled:opacity-60 ${
              deliveryOn ? 'bg-red-500 hover:bg-red-600' : 'bg-green-600 hover:bg-green-700'
            }`}
          >
            {saving ? (
              <span className="inline-flex items-center gap-2 justify-center"><Loader2 className="animate-spin" size={18} /> Guardando</span>
            ) : deliveryOn ? (
              'Quitar delivery'
            ) : (
              'Devolver delivery'
            )}
          </button>
        </section>

        <section className="bg-white rounded-3xl border border-slate-100 p-5 sm:p-6 space-y-4 lg:col-span-2">
          <div className="flex items-start gap-3">
            <Clock className="text-orange-500 shrink-0" size={22} />
            <div className="min-w-0">
              <h2 className="font-black uppercase italic tracking-tighter text-slate-900 text-lg sm:text-xl">Horario web por día</h2>
              <p className="text-xs font-bold text-slate-800 mt-1">
                Configura apertura y cierre por cada día de la semana (hora de Chile).
              </p>
            </div>
          </div>

          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={useCustomHours}
              onChange={(e) => setUseCustomHours(e.target.checked)}
              className="w-5 h-5 accent-orange-500 shrink-0"
            />
            <span className="text-sm font-black text-slate-800">Personalizar horarios por día</span>
          </label>

          {useCustomHours ? (
            <div className="space-y-2.5">
              {days.map((d, idx) => (
                <div
                  key={d.day}
                  className={`flex flex-col sm:flex-row sm:items-center gap-3 rounded-2xl border p-3.5 transition-colors ${
                    d.enabled ? 'bg-white border-slate-200' : 'bg-slate-50 border-slate-100 opacity-75'
                  }`}
                >
                  <div className="flex items-center justify-between sm:w-44 shrink-0 gap-2">
                    <span className="font-black uppercase italic text-sm text-slate-900">{d.label}</span>
                    <button
                      type="button"
                      onClick={() => updateDay(d.day, { enabled: !d.enabled })}
                      className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider transition-colors ${
                        d.enabled
                          ? 'bg-green-100 text-green-700 hover:bg-green-200'
                          : 'bg-red-100 text-red-600 hover:bg-red-200'
                      }`}
                    >
                      {d.enabled ? 'Abierto' : 'Cerrado'}
                    </button>
                  </div>

                  {d.enabled ? (
                    <div className="grid grid-cols-2 sm:flex sm:items-center gap-2.5 flex-1 min-w-0">
                      <label className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 flex-1 min-w-0">
                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-600 sm:w-11 shrink-0">Abre</span>
                        <input
                          type="time"
                          value={d.opensAt}
                          onChange={(e) => updateDay(d.day, { opensAt: e.target.value })}
                          className="w-full min-w-0 min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white font-black text-slate-900 text-sm"
                        />
                      </label>
                      <label className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 flex-1 min-w-0">
                        <span className="text-[10px] font-black uppercase tracking-widest text-slate-600 sm:w-12 shrink-0">Cierra</span>
                        <input
                          type="time"
                          value={d.closesAt}
                          onChange={(e) => updateDay(d.day, { closesAt: e.target.value })}
                          className="w-full min-w-0 min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white font-black text-slate-900 text-sm"
                        />
                      </label>
                      {idx === 0 && (
                        <button
                          type="button"
                          onClick={() => copyToAllDays(d)}
                          className="col-span-2 sm:col-span-1 min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-[10px] font-black uppercase tracking-wider shrink-0"
                          title="Copiar horario de Lunes a toda la semana"
                        >
                          Copiar a todos
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs font-bold text-slate-500 italic">No se reciben pedidos web este día</p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-sm font-bold text-slate-800 bg-slate-50 rounded-2xl p-4 space-y-1">
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-600">Horario por defecto del servidor</p>
              <p>
                {data?.status.schedule?.length
                  ? data.status.schedule.map((s) => `${s.label}: ${s.closed ? 'Cerrado' : `${s.opensAt}–${s.closesAt}`}`).join(' · ')
                  : 'Lun–Mié 14:30–21:00 · Jue–Dom 11:30–22:00'}
              </p>
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={saving}
              onClick={() =>
                void patch(
                  useCustomHours
                    ? {
                        scheduleDays: days.map(({ day, enabled: en, opensAt: o, closesAt: c }) => ({
                          day,
                          enabled: en,
                          opensAt: o,
                          closesAt: c,
                        })),
                      }
                    : { webHours: null },
                  useCustomHours ? 'Horarios por día guardados.' : 'Restaurado horario por defecto del servidor.',
                )
              }
              className="w-full sm:w-auto sm:min-w-56 py-4 px-6 rounded-2xl bg-slate-900 text-white font-black uppercase italic tracking-tight hover:bg-black disabled:opacity-60"
            >
              {saving ? 'Guardando...' : 'Guardar horario'}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
