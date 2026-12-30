import {
    chileWallClockToUtc,
    formatClp,
    getChileParts,
    parseReminderInput,
} from './telegram-time';

describe('telegram-time', () => {
    // 2026-12-30 12:00:00 Chile (UTC-3 => 15:00:00Z, miércoles = weekday 3)
    const now = chileWallClockToUtc(2026, 12, 30, 12, 0);

    it('convierte hora de pared Chile a UTC y vuelve consistente', () => {
        const parts = getChileParts(now);
        expect(parts.year).toBe(2026);
        expect(parts.month).toBe(12);
        expect(parts.day).toBe(30);
        expect(parts.hour).toBe(12);
        expect(parts.minute).toBe(0);
        expect(parts.weekday).toBe(3); // miércoles
    });

    it('parsea recordatorio por hora directa de hoy', () => {
        const res = parseReminderInput('18:30 revisar bebidas', now);
        expect('error' in res).toBe(false);
        if (!('error' in res)) {
            expect(res.scheduleType).toBe('ONCE');
            expect(res.text).toBe('revisar bebidas');
            const p = getChileParts(res.nextRunAt);
            expect(p.day).toBe(30);
            expect(p.hour).toBe(18);
            expect(p.minute).toBe(30);
        }
    });

    it('parsea recordatorio mañana HH:MM', () => {
        const res = parseReminderInput('mañana 09:00 pedir salmón', now);
        expect('error' in res).toBe(false);
        if (!('error' in res)) {
            expect(res.scheduleType).toBe('ONCE');
            const p = getChileParts(res.nextRunAt);
            expect(p.day).toBe(31);
            expect(p.hour).toBe(9);
            expect(p.minute).toBe(0);
        }
    });

    it('parsea recordatorio semanal por día de semana', () => {
        const res = parseReminderInput('lunes 08:30 revisar arroz', now);
        expect('error' in res).toBe(false);
        if (!('error' in res)) {
            expect(res.scheduleType).toBe('WEEKLY');
            expect(res.dayOfWeek).toBe(1);
            const p = getChileParts(res.nextRunAt);
            expect(p.weekday).toBe(1);
            expect(p.year).toBe(2027);
            expect(p.month).toBe(1);
            expect(p.day).toBe(4);
            expect(p.hour).toBe(8);
            expect(p.minute).toBe(30);
        }
    });

    it('parsea recordatorio diario y relativo', () => {
        const daily = parseReminderInput('diario 09:15 revisar bodega', now);
        expect('error' in daily).toBe(false);
        if (!('error' in daily)) {
            expect(daily.scheduleType).toBe('DAILY');
            const p = getChileParts(daily.nextRunAt);
            expect(p.day).toBe(31);
            expect(p.hour).toBe(9);
            expect(p.minute).toBe(15);
        }

        const rel = parseReminderInput('en 2h revisar congelador', now);
        expect('error' in rel).toBe(false);
        if (!('error' in rel)) {
            expect(rel.scheduleType).toBe('ONCE');
            const p = getChileParts(rel.nextRunAt);
            expect(p.hour).toBe(14);
            expect(p.minute).toBe(0);
        }
    });

    it('formatea CLP correctamente', () => {
        expect(formatClp(184500)).toBe('$184.500');
        expect(formatClp(-5000)).toBe('-$5.000');
        expect(formatClp(0)).toBe('$0');
    });
});
