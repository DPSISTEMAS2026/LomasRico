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
    return strictCache?.value ?? false;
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

export type DayHours = { days: number[]; opensAt: string; closesAt: string; label: string };

/**
 * Horario de pedidos web (America/Santiago).
 * Default: Lun–Mié 14:30–21:00 · Jue–Dom 11:30–22:00
 *
 * Override:
 *   WEB_HOURS_SCHEDULE / WEB_HOURS (env)
 *   StoreSettings.webHours desde el panel ("11:00-22:00")
 */
const DEFAULT_SCHEDULE: DayHours[] = [
  { days: [1, 2, 3], opensAt: '14:30', closesAt: '21:00', label: 'Lun–Mié' },
  { days: [0, 4, 5, 6], opensAt: '11:30', closesAt: '22:00', label: 'Jue–Dom' },
];

function toMin(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
}

export function parseSchedule(webHoursOverride?: string | null): DayHours[] {
  const fromPanel = String(webHoursOverride || '').trim();
  if (/^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(fromPanel)) {
    const [opensAt, closesAt] = fromPanel.split('-');
    return [{ days: [0, 1, 2, 3, 4, 5, 6], opensAt, closesAt, label: 'Todos los días' }];
  }

  const raw = String(process.env.WEB_HOURS_SCHEDULE || '').trim();
  if (raw) {
    const parsed: DayHours[] = [];
    for (const part of raw.split(';').map((s) => s.trim()).filter(Boolean)) {
      const m = part.match(/^([\d,]+):(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/);
      if (!m) continue;
      const days = m[1].split(',').map((d) => Number(d.trim())).filter((d) => d >= 0 && d <= 6);
      if (!days.length) continue;
      parsed.push({ days, opensAt: m[2], closesAt: m[3], label: days.join(',') });
    }
    if (parsed.length) return parsed;
  }

  const simple = String(process.env.WEB_HOURS || '').trim();
  if (/^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(simple)) {
    const [opensAt, closesAt] = simple.split('-');
    return [{ days: [0, 1, 2, 3, 4, 5, 6], opensAt, closesAt, label: 'Todos los días' }];
  }

  return DEFAULT_SCHEDULE;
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
  const { day, current } = chileClock(now);
  const today = schedule.find((s) => s.days.includes(day)) || schedule[0];
  const { opensAt, closesAt } = today;
  const start = toMin(opensAt);
  const end = toMin(closesAt);
  const open = start <= end ? current >= start && current < end : current >= start || current < end;

  return {
    open,
    opensAt,
    closesAt,
    schedule: schedule.map(({ label, opensAt: o, closesAt: c }) => ({ label, opensAt: o, closesAt: c })),
  };
}
