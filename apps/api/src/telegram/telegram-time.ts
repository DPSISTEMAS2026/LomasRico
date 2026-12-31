const CHILE_TZ = 'America/Santiago';

export interface ChileParts {
    year: number;
    month: number; // 1-12
    day: number; // 1-31
    hour: number; // 0-23
    minute: number; // 0-59
    second: number; // 0-59
    weekday: number; // 0=Domingo .. 6=Sábado
}

const WEEKDAY_MAP: Record<string, number> = {
    sun: 0,
    mon: 1,
    tue: 2,
    wed: 3,
    thu: 4,
    fri: 5,
    sat: 6,
};

export const WEEKDAY_NAMES_ES = [
    'domingo',
    'lunes',
    'martes',
    'miércoles',
    'jueves',
    'viernes',
    'sábado',
];

const WEEKDAY_INPUT_MAP: Record<string, number> = {
    domingo: 0,
    dom: 0,
    lunes: 1,
    lun: 1,
    martes: 2,
    mar: 2,
    miercoles: 3,
    mie: 3,
    jueves: 4,
    jue: 4,
    viernes: 5,
    vie: 5,
    sabado: 6,
    sab: 6,
};

function stripAccents(value: string): string {
    return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function getChileParts(date: Date = new Date()): ChileParts {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
            timeZone: CHILE_TZ,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            weekday: 'short',
            hourCycle: 'h23',
        })
            .formatToParts(date)
            .map((p) => [p.type, p.value]),
    );

    const rawHour = Number(parts.hour || 0);
    return {
        year: Number(parts.year),
        month: Number(parts.month),
        day: Number(parts.day),
        hour: rawHour === 24 ? 0 : rawHour,
        minute: Number(parts.minute || 0),
        second: Number(parts.second || 0),
        weekday: WEEKDAY_MAP[String(parts.weekday || '').slice(0, 3).toLowerCase()] ?? 0,
    };
}

function getChileOffsetMinutes(date: Date): number {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
            timeZone: CHILE_TZ,
            timeZoneName: 'longOffset',
        })
            .formatToParts(date)
            .map((p) => [p.type, p.value]),
    );
    const match = /GMT([+-])(\d{2}):?(\d{2})?/.exec(parts.timeZoneName || '');
    if (!match) return -180;
    const sign = match[1] === '-' ? -1 : 1;
    return sign * (Number(match[2]) * 60 + Number(match[3] || 0));
}

/**
 * Convierte fecha/hora de reloj de pared en Chile (America/Santiago) a Date UTC exacto,
 * respetando cambios de horario de verano/invierno.
 */
export function chileWallClockToUtc(
    year: number,
    month: number,
    day: number,
    hour: number,
    minute: number,
): Date {
    const naiveUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
    // Primera aproximación de offset y refinamiento (resuelve bordes DST)
    const off1 = getChileOffsetMinutes(new Date(naiveUtcMs));
    const guess1 = new Date(naiveUtcMs - off1 * 60_000);
    const off2 = getChileOffsetMinutes(guess1);
    return new Date(naiveUtcMs - off2 * 60_000);
}

export function getChileDayBounds(date: Date = new Date()): {
    start: Date;
    end: Date;
    dateKey: string;
} {
    const p = getChileParts(date);
    const start = chileWallClockToUtc(p.year, p.month, p.day, 0, 0);
    // Siguiente día calendario en Chile
    const nextCal = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
    const end = chileWallClockToUtc(
        nextCal.getUTCFullYear(),
        nextCal.getUTCMonth() + 1,
        nextCal.getUTCDate(),
        0,
        0,
    );
    const dateKey = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    return { start, end, dateKey };
}

export function formatChileTime(date: Date | string): string {
    const d = typeof date === 'string' ? new Date(date) : date;
    const p = getChileParts(d);
    return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

export function formatChileDateTime(date: Date | string): string {
    const d = typeof date === 'string' ? new Date(date) : date;
    const p = getChileParts(d);
    const dayName = WEEKDAY_NAMES_ES[p.weekday]?.slice(0, 3) || '';
    return `${dayName} ${String(p.day).padStart(2, '0')}/${String(p.month).padStart(2, '0')} ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

export function formatClp(amount: number): string {
    const n = Math.round(Number(amount) || 0);
    const abs = Math.abs(n).toLocaleString('es-CL');
    return n < 0 ? `-$${abs}` : `$${abs}`;
}

export function escapeHtml(text: unknown): string {
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

export function paymentMethodLabel(method?: string | null): string {
    const key = String(method || '').toUpperCase();
    const map: Record<string, string> = {
        CASH: 'Efectivo',
        CARD: 'Tarjeta / TUU',
        DEBIT: 'Débito',
        CREDIT: 'Crédito',
        TRANSFER: 'Transferencia',
        MERCADOPAGO: 'Mercado Pago',
        MERCADO_PAGO: 'Mercado Pago',
        MP_POINT: 'MP Point',
        TUU: 'TUU',
        JUNAEB: 'Junaeb',
        EDENRED: 'Edenred',
        PLUXEE: 'Pluxee',
        FOOD_CARD: 'Tarjeta Alimentación',
        OTHER: 'Otro',
    };
    return map[key] || key || 'Otro';
}

export function channelLabel(channel?: string | null): string {
    const key = String(channel || '').toUpperCase();
    const map: Record<string, string> = {
        WEB: 'Web',
        POS: 'POS Local',
        SALON: 'Salón',
        DINE_IN: 'Salón',
        WHATSAPP: 'WhatsApp',
        UBER_EATS: 'Uber Eats',
        PEDIDOS_YA: 'PedidosYa',
        DELIVERY: 'Delivery',
    };
    return map[key] || key || 'Otro';
}

export type ReminderScheduleType = 'ONCE' | 'DAILY' | 'WEEKLY';

export interface ParsedReminder {
    scheduleType: ReminderScheduleType;
    dayOfWeek: number | null;
    hour: number;
    minute: number;
    nextRunAt: Date;
    text: string;
}

function parseClock(token: string): { hour: number; minute: number } | null {
    const m = /^(\d{1,2}):(\d{2})$/.exec(token.trim());
    if (!m) return null;
    const hour = Number(m[1]);
    const minute = Number(m[2]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
    return { hour, minute };
}

export function computeNextRun(
    scheduleType: ReminderScheduleType,
    dayOfWeek: number | null,
    hour: number,
    minute: number,
    afterDate: Date = new Date(),
): Date {
    const p = getChileParts(afterDate);

    if (scheduleType === 'DAILY') {
        const todayCandidate = chileWallClockToUtc(p.year, p.month, p.day, hour, minute);
        if (todayCandidate.getTime() > afterDate.getTime() + 15_000) {
            return todayCandidate;
        }
        const nextCal = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
        return chileWallClockToUtc(
            nextCal.getUTCFullYear(),
            nextCal.getUTCMonth() + 1,
            nextCal.getUTCDate(),
            hour,
            minute,
        );
    }

    if (scheduleType === 'WEEKLY' && dayOfWeek !== null) {
        let delta = (dayOfWeek - p.weekday + 7) % 7;
        const candidateCal = new Date(Date.UTC(p.year, p.month - 1, p.day + delta));
        const candidate = chileWallClockToUtc(
            candidateCal.getUTCFullYear(),
            candidateCal.getUTCMonth() + 1,
            candidateCal.getUTCDate(),
            hour,
            minute,
        );
        if (candidate.getTime() <= afterDate.getTime() + 15_000) {
            delta += 7;
            const nextCal = new Date(Date.UTC(p.year, p.month - 1, p.day + delta));
            return chileWallClockToUtc(
                nextCal.getUTCFullYear(),
                nextCal.getUTCMonth() + 1,
                nextCal.getUTCDate(),
                hour,
                minute,
            );
        }
        return candidate;
    }

    const todayCandidate = chileWallClockToUtc(p.year, p.month, p.day, hour, minute);
    if (todayCandidate.getTime() > afterDate.getTime() + 15_000) {
        return todayCandidate;
    }
    const nextCal = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
    return chileWallClockToUtc(
        nextCal.getUTCFullYear(),
        nextCal.getUTCMonth() + 1,
        nextCal.getUTCDate(),
        hour,
        minute,
    );
}

/**
 * Parsea el texto de `/recordar <cuándo> <mensaje>`:
 * - `/recordar 18:30 revisar stock bebidas` (hoy, o mañana si ya pasó)
 * - `/recordar hoy 18:30 revisar stock`
 * - `/recordar mañana 09:00 pedir salmón`
 * - `/recordar diario 09:00 revisar bodega`
 * - `/recordar lunes 08:30 pedir palta` (recurrente cada lunes)
 * - `/recordar 31/12 09:00 comprar envases` (una vez en fecha específica)
 * - `/recordar en 30m revisar horno` / `/recordar en 2h revisar congelador`
 */
export function parseReminderInput(
    rawInput: string,
    now: Date = new Date(),
): ParsedReminder | { error: string } {
    const clean = rawInput.trim().replace(/\s+/g, ' ');
    if (!clean) {
        return {
            error:
                'Falta cuándo y qué recordar.\n\nEjemplos:\n' +
                '• <code>/recordar 18:00 revisar bebidas</code>\n' +
                '• <code>/recordar mañana 09:00 pedir salmón</code>\n' +
                '• <code>/recordar lunes 08:30 revisar arroz</code>\n' +
                '• <code>/recordar diario 09:00 revisar bodega</code>\n' +
                '• <code>/recordar en 2h revisar congelador</code>',
        };
    }

    const tokens = clean.split(' ');
    const firstNorm = stripAccents(tokens[0]).toLowerCase();

    // 1. Relativo: "en 30m ..." o "en 2h ..."
    if (firstNorm === 'en' && tokens.length >= 3) {
        const relMatch = /^(\d+)(m|min|mins|h|hr|hrs|d)$/i.exec(tokens[1]);
        if (relMatch) {
            const qty = Number(relMatch[1]);
            const unit = relMatch[2].toLowerCase();
            const text = tokens.slice(2).join(' ').trim();
            if (!text) return { error: 'Falta el texto del recordatorio.' };
            const mins =
                unit.startsWith('h') ? qty * 60 : unit === 'd' ? qty * 1440 : qty;
            if (mins < 1 || mins > 60 * 24 * 60) {
                return { error: 'Usa un tiempo entre 1 minuto y 60 días.' };
            }
            const nextRunAt = new Date(now.getTime() + mins * 60_000);
            const p = getChileParts(nextRunAt);
            return {
                scheduleType: 'ONCE',
                dayOfWeek: null,
                hour: p.hour,
                minute: p.minute,
                nextRunAt,
                text,
            };
        }
    }

    // 2. "todos los dias HH:MM ..." o "cada dia HH:MM ..."
    const lowerAll = stripAccents(clean).toLowerCase();
    const dailyPhrase = /^(todos los dias|cada dia|diario)\s+(\d{1,2}:\d{2})\s+(.+)$/.exec(lowerAll);
    if (dailyPhrase) {
        const clock = parseClock(dailyPhrase[2]);
        if (!clock) return { error: 'Hora inválida. Usa formato HH:MM (ej: 09:00).' };
        // Recuperar texto respetando mayúsculas originales
        const clockIdx = clean.indexOf(dailyPhrase[2]);
        const text = clean.slice(clockIdx + dailyPhrase[2].length).trim();
        if (!text) return { error: 'Falta el texto del recordatorio.' };
        return {
            scheduleType: 'DAILY',
            dayOfWeek: null,
            hour: clock.hour,
            minute: clock.minute,
            nextRunAt: computeNextRun('DAILY', null, clock.hour, clock.minute, now),
            text,
        };
    }

    // 3. Hora directa: "18:30 texto..."
    const directClock = parseClock(tokens[0]);
    if (directClock) {
        const text = tokens.slice(1).join(' ').trim();
        if (!text) return { error: 'Falta el texto del recordatorio.' };
        return {
            scheduleType: 'ONCE',
            dayOfWeek: null,
            hour: directClock.hour,
            minute: directClock.minute,
            nextRunAt: computeNextRun('ONCE', null, directClock.hour, directClock.minute, now),
            text,
        };
    }

    // 4. "hoy HH:MM texto..." o "mañana HH:MM texto..."
    if ((firstNorm === 'hoy' || firstNorm === 'manana') && tokens.length >= 3) {
        const clock = parseClock(tokens[1]);
        if (!clock) return { error: 'Hora inválida. Usa formato HH:MM (ej: mañana 09:00 pedir salmón).' };
        const text = tokens.slice(2).join(' ').trim();
        if (!text) return { error: 'Falta el texto del recordatorio.' };
        const p = getChileParts(now);
        const addDays = firstNorm === 'manana' ? 1 : 0;
        const targetCal = new Date(Date.UTC(p.year, p.month - 1, p.day + addDays));
        let nextRunAt = chileWallClockToUtc(
            targetCal.getUTCFullYear(),
            targetCal.getUTCMonth() + 1,
            targetCal.getUTCDate(),
            clock.hour,
            clock.minute,
        );
        if (firstNorm === 'hoy' && nextRunAt.getTime() <= now.getTime()) {
            return { error: `Las ${tokens[1]} de hoy ya pasaron. Usa "mañana ${tokens[1]}" si es para mañana.` };
        }
        return {
            scheduleType: 'ONCE',
            dayOfWeek: null,
            hour: clock.hour,
            minute: clock.minute,
            nextRunAt,
            text,
        };
    }

    // 5. Día de semana recurrente: "lunes 08:30 texto..."
    if (firstNorm in WEEKDAY_INPUT_MAP && tokens.length >= 3) {
        const dayOfWeek = WEEKDAY_INPUT_MAP[firstNorm];
        const clock = parseClock(tokens[1]);
        if (!clock) return { error: `Hora inválida. Ejemplo: /recordar ${tokens[0]} 09:00 pedir salmón` };
        const text = tokens.slice(2).join(' ').trim();
        if (!text) return { error: 'Falta el texto del recordatorio.' };
        return {
            scheduleType: 'WEEKLY',
            dayOfWeek,
            hour: clock.hour,
            minute: clock.minute,
            nextRunAt: computeNextRun('WEEKLY', dayOfWeek, clock.hour, clock.minute, now),
            text,
        };
    }

    // 6. Fecha específica: "31/12 09:00 texto..."
    const dateMatch = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(tokens[0]);
    if (dateMatch && tokens.length >= 3) {
        const day = Number(dateMatch[1]);
        const month = Number(dateMatch[2]);
        const p = getChileParts(now);
        let year = dateMatch[3]
            ? Number(dateMatch[3].length === 2 ? `20${dateMatch[3]}` : dateMatch[3])
            : p.year;
        const clock = parseClock(tokens[1]);
        if (!clock || month < 1 || month > 12 || day < 1 || day > 31) {
            return { error: 'Fecha u hora inválida. Ejemplo: /recordar 31/12 09:00 comprar envases' };
        }
        const text = tokens.slice(2).join(' ').trim();
        if (!text) return { error: 'Falta el texto del recordatorio.' };
        let nextRunAt = chileWallClockToUtc(year, month, day, clock.hour, clock.minute);
        if (!dateMatch[3] && nextRunAt.getTime() <= now.getTime()) {
            year += 1;
            nextRunAt = chileWallClockToUtc(year, month, day, clock.hour, clock.minute);
        }
        return {
            scheduleType: 'ONCE',
            dayOfWeek: null,
            hour: clock.hour,
            minute: clock.minute,
            nextRunAt,
            text,
        };
    }

    return {
        error:
            'No entendí el horario.\n\nUsa uno de estos formatos:\n' +
            '• <code>/recordar 18:00 revisar bebidas</code>\n' +
            '• <code>/recordar mañana 09:00 pedir salmón</code>\n' +
            '• <code>/recordar lunes 08:30 revisar arroz</code>\n' +
            '• <code>/recordar diario 09:00 revisar bodega</code>\n' +
            '• <code>/recordar en 2h revisar congelador</code>',
    };
}
