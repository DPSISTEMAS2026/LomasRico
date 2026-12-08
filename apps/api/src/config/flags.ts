/** Inventario en pausa salvo INVENTORY_ENFORCEMENT=true */
export function isInventoryEnforced(): boolean {
  return process.env.INVENTORY_ENFORCEMENT === 'true';
}

let strictCache: { value: boolean; ts: number } | null = null;
const STRICT_CACHE_TTL_MS = 5_000;

export function setStrictInventoryCache(enabled: boolean): void {
  strictCache = { value: Boolean(enabled), ts: Date.now() };
}

/**
 * Control estricto de stock (oculta agotados y descuenta al vender).
 * Desactivado por defecto; se activa por env (INVENTORY_ENFORCEMENT=true) o desde el panel (InventoryAlertSettings.strictStockEnabled).
 */
export async function isStrictInventoryEnabled(prisma?: any): Promise<boolean> {
  if (process.env.INVENTORY_ENFORCEMENT === 'true') return true;
  if (strictCache && Date.now() - strictCache.ts < STRICT_CACHE_TTL_MS) {
    return strictCache.value;
  }
  if (!prisma) return strictCache?.value ?? false;
  try {
    const row = await prisma.inventoryAlertSettings?.findUnique({
      where: { id: 'default' },
      select: { strictStockEnabled: true },
    });
    const enabled = Boolean(row?.strictStockEnabled);
    strictCache = { value: enabled, ts: Date.now() };
    return enabled;
  } catch {
    const fallback = strictCache?.value ?? false;
    strictCache = { value: fallback, ts: Date.now() };
    return fallback;
  }
}

/** Kill-switch de entorno (Render). El panel dueño usa StoreSettings en DB. */
export function isWebOrdersEnabledFromEnv(): boolean {
  const v = String(process.env.WEB_ORDERS_ENABLED ?? 'true').trim().toLowerCase();
  return v !== 'false' && v !== '0' && v !== 'off';
}

/** @deprecated Preferir StoreSettingsService.isWebOrdersEnabled() */
export function isWebOrdersEnabled(): boolean {
  return isWebOrdersEnabledFromEnv();
}

export type DayHours = { days: number[]; opensAt: string; closesAt: string; label: string; closed?: boolean };

export type DayScheduleSlot = {
  day: number;
  label: string;
  short: string;
  enabled: boolean;
  opensAt: string;
  closesAt: string;
};

export const WEEK_DAYS: { day: number; label: string; short: string }[] = [
  { day: 1, label: 'Lunes', short: 'Lun' },
  { day: 2, label: 'Martes', short: 'Mar' },
  { day: 3, label: 'Miércoles', short: 'Mié' },
  { day: 4, label: 'Jueves', short: 'Jue' },
  { day: 5, label: 'Viernes', short: 'Vie' },
  { day: 6, label: 'Sábado', short: 'Sáb' },
  { day: 0, label: 'Domingo', short: 'Dom' },
];

const DAY_SHORT_BY_NUM = new Map(WEEK_DAYS.map((d) => [d.day, d.short]));

/**
 * Horario de pedidos web (America/Santiago).
 * Default: Lun–Mié 14:30–21:00 · Jue–Dom 11:30–22:00
 *
 * Override:
 *   WEB_HOURS_SCHEDULE / WEB_HOURS (env)
 *   StoreSettings.webHours desde el panel:
 *     - "11:00-22:00" (mismo horario todos los días)
 *     - "1:14:30-21:00;2:14:30-21:00;...;0:closed" (por día)
 */
const DEFAULT_SCHEDULE: DayHours[] = [
  { days: [1, 2, 3], opensAt: '14:30', closesAt: '21:00', label: 'Lun–Mié' },
  { days: [0, 4, 5, 6], opensAt: '11:30', closesAt: '22:00', label: 'Jue–Dom' },
];

function toMin(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
}

export function normalizeHHMM(raw: string): string | null {
  const m = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function parseScheduleString(raw: string): DayHours[] | null {
  const clean = String(raw || '').trim();
  if (!clean) return null;

  if (/^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(clean)) {
    const [oRaw, cRaw] = clean.split('-');
    const opensAt = normalizeHHMM(oRaw);
    const closesAt = normalizeHHMM(cRaw);
    if (!opensAt || !closesAt) return null;
    return [{ days: [0, 1, 2, 3, 4, 5, 6], opensAt, closesAt, label: 'Todos los días' }];
  }

  const parsed: DayHours[] = [];
  for (const part of clean.split(';').map((s) => s.trim()).filter(Boolean)) {
    const m = part.match(/^([\d,]+):(closed|off|\d{1,2}:\d{2}-\d{1,2}:\d{2})$/i);
    if (!m) return null;
    const days = [...new Set(m[1].split(',').map((d) => Number(d.trim())).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))];
    if (!days.length) return null;
    const label = days.map((d) => DAY_SHORT_BY_NUM.get(d) ?? String(d)).join(', ');
    if (/^(closed|off)$/i.test(m[2])) {
      parsed.push({ days, opensAt: '', closesAt: '', label, closed: true });
      continue;
    }
    const [oRaw, cRaw] = m[2].split('-');
    const opensAt = normalizeHHMM(oRaw);
    const closesAt = normalizeHHMM(cRaw);
    if (!opensAt || !closesAt) return null;
    parsed.push({ days, opensAt, closesAt, label });
  }
  return parsed.length ? parsed : null;
}

export function parseSchedule(webHoursOverride?: string | null): DayHours[] {
  const fromPanel = parseScheduleString(String(webHoursOverride || ''));
  if (fromPanel) return fromPanel;

  const fromEnvSchedule = parseScheduleString(String(process.env.WEB_HOURS_SCHEDULE || ''));
  if (fromEnvSchedule) return fromEnvSchedule;

  const fromEnvSimple = parseScheduleString(String(process.env.WEB_HOURS || ''));
  if (fromEnvSimple) return fromEnvSimple;

  return DEFAULT_SCHEDULE;
}

export function scheduleDaysList(webHoursOverride?: string | null): DayScheduleSlot[] {
  const schedule = parseSchedule(webHoursOverride);
  return WEEK_DAYS.map(({ day, label, short }) => {
    const entry = schedule.find((s) => s.days.includes(day));
    if (!entry || entry.closed) {
      return { day, label, short, enabled: false, opensAt: '11:30', closesAt: '22:00' };
    }
    return {
      day,
      label,
      short,
      enabled: true,
      opensAt: entry.opensAt,
      closesAt: entry.closesAt,
    };
  });
}

function chileClock(now: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Santiago',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const weekday = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
  const dayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    day: dayMap[weekday] ?? 1,
    current: Number(parts.find((p) => p.type === 'hour')?.value || 0) * 60
      + Number(parts.find((p) => p.type === 'minute')?.value || 0),
  };
}

export function storeStatus(now = new Date(), webHoursOverride?: string | null) {
  const schedule = parseSchedule(webHoursOverride);
  const days = scheduleDaysList(webHoursOverride);
  const { day, current } = chileClock(now);
  const today = schedule.find((s) => s.days.includes(day));
  const closedToday = !today || today.closed === true || !today.opensAt || !today.closesAt;

  let open = false;
  const opensAt = closedToday ? '' : today.opensAt;
  const closesAt = closedToday ? '' : today.closesAt;

  if (!closedToday) {
    const start = toMin(opensAt);
    const end = toMin(closesAt);
    open = start <= end ? current >= start && current < end : current >= start || current < end;
  }

  return {
    open,
    closedToday,
    opensAt,
    closesAt,
    todayLabel: DAY_SHORT_BY_NUM.get(day) || '',
    schedule: schedule.map(({ label, opensAt: o, closesAt: c, closed }) => ({
      label,
      opensAt: o,
      closesAt: c,
      ...(closed ? { closed: true } : {}),
    })),
    days,
  };
}

const MIN_SCHEDULE_LEAD_MS = 65 * 60_000;
const MAX_SCHEDULE_DAYS = 60;

export function formatChileScheduled(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const datePart = d.toLocaleDateString('es-CL', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'America/Santiago',
  });
  const timePart = d.toLocaleTimeString('es-CL', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'America/Santiago',
  });
  return `${datePart} ${timePart}`;
}

export function validateScheduledDateTime(
  rawIso: string,
  webHoursOverride?: string | null,
  now = new Date(),
): { ok: true; iso: string; label: string } | { ok: false; message: string } {
  const target = new Date(String(rawIso || '').trim());
  if (Number.isNaN(target.getTime())) {
    return { ok: false, message: 'Fecha u hora programada inválida.' };
  }
  const diffMs = target.getTime() - now.getTime();
  if (diffMs < MIN_SCHEDULE_LEAD_MS) {
    return { ok: false, message: 'Programa tu pedido con al menos 1 hora y 15 minutos de anticipación.' };
  }
  if (diffMs > MAX_SCHEDULE_DAYS * 24 * 60 * 60_000) {
    return { ok: false, message: `Puedes programar hasta con ${MAX_SCHEDULE_DAYS} días de anticipación.` };
  }

  const schedule = parseSchedule(webHoursOverride);
  const { day, current } = chileClock(target);
  const slot = schedule.find((s) => s.days.includes(day));
  if (!slot || slot.closed || !slot.opensAt || !slot.closesAt) {
    const dayName = WEEK_DAYS.find((d) => d.day === day)?.label || 'ese día';
    return { ok: false, message: `No atendemos los días ${dayName}. Elige otra fecha.` };
  }

  const start = toMin(slot.opensAt);
  const end = toMin(slot.closesAt);
  const inside = start <= end ? current >= start && current <= end : current >= start || current <= end;
  if (!inside) {
    return {
      ok: false,
      message: `Para ese día recibimos pedidos programados entre ${slot.opensAt} y ${slot.closesAt}.`,
    };
  }

  const iso = target.toISOString();
  return { ok: true, iso, label: formatChileScheduled(iso) };
}
