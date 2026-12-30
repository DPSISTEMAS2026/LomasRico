import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../database/prisma.service';
import { computeNextRun, ReminderScheduleType } from './telegram-time';

export interface TelegramBuyItemRow {
    id: string;
    text: string;
    addedBy: string;
    status: string;
    doneBy: string | null;
    createdAt: Date;
    doneAt: Date | null;
}

export interface TelegramReminderRow {
    id: string;
    text: string;
    createdBy: string;
    scheduleType: ReminderScheduleType;
    dayOfWeek: number | null;
    hour: number;
    minute: number;
    nextRunAt: Date;
    lastRunAt: Date | null;
    isActive: boolean;
    createdAt: Date;
}

@Injectable()
export class TelegramStoreService implements OnModuleInit {
    private readonly logger = new Logger('TelegramStore');
    private tablesReady = false;

    constructor(private readonly prisma: PrismaService) {}

    async onModuleInit() {
        await this.ensureTables();
    }

    async ensureTables() {
        if (this.tablesReady) return;
        try {
            await this.prisma.$executeRawUnsafe(`
                CREATE TABLE IF NOT EXISTS "TelegramBuyItem" (
                    "id" TEXT PRIMARY KEY,
                    "text" TEXT NOT NULL,
                    "addedBy" TEXT NOT NULL,
                    "status" TEXT NOT NULL DEFAULT 'OPEN',
                    "doneBy" TEXT,
                    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    "doneAt" TIMESTAMPTZ
                );
            `);
            await this.prisma.$executeRawUnsafe(`
                CREATE INDEX IF NOT EXISTS "TelegramBuyItem_status_idx"
                ON "TelegramBuyItem"("status", "createdAt");
            `);
            await this.prisma.$executeRawUnsafe(`
                CREATE TABLE IF NOT EXISTS "TelegramReminder" (
                    "id" TEXT PRIMARY KEY,
                    "text" TEXT NOT NULL,
                    "createdBy" TEXT NOT NULL,
                    "scheduleType" TEXT NOT NULL DEFAULT 'ONCE',
                    "dayOfWeek" INTEGER,
                    "hour" INTEGER NOT NULL,
                    "minute" INTEGER NOT NULL,
                    "nextRunAt" TIMESTAMPTZ NOT NULL,
                    "lastRunAt" TIMESTAMPTZ,
                    "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
                    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
                );
            `);
            await this.prisma.$executeRawUnsafe(`
                CREATE INDEX IF NOT EXISTS "TelegramReminder_active_next_idx"
                ON "TelegramReminder"("isActive", "nextRunAt");
            `);
            await this.prisma.$executeRawUnsafe(`
                CREATE TABLE IF NOT EXISTS "TelegramMeta" (
                    "key" TEXT PRIMARY KEY,
                    "value" TEXT NOT NULL,
                    "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
                );
            `);
            this.tablesReady = true;
        } catch (err: any) {
            this.logger.warn(`ensureTables falló: ${err?.message || err}`);
        }
    }

    async addBuyItems(items: string[], addedBy: string): Promise<TelegramBuyItemRow[]> {
        await this.ensureTables();
        const created: TelegramBuyItemRow[] = [];
        for (const raw of items) {
            const text = raw.trim().slice(0, 180);
            if (!text) continue;
            const id = randomUUID().slice(0, 8);
            await this.prisma.$executeRaw`
                INSERT INTO "TelegramBuyItem" ("id", "text", "addedBy", "status", "createdAt")
                VALUES (${id}, ${text}, ${addedBy.slice(0, 60)}, 'OPEN', NOW())
            `;
            created.push({
                id,
                text,
                addedBy,
                status: 'OPEN',
                doneBy: null,
                createdAt: new Date(),
                doneAt: null,
            });
        }
        return created;
    }

    async listOpenBuyItems(): Promise<TelegramBuyItemRow[]> {
        await this.ensureTables();
        return this.prisma.$queryRaw<TelegramBuyItemRow[]>`
            SELECT "id", "text", "addedBy", "status", "doneBy", "createdAt", "doneAt"
            FROM "TelegramBuyItem"
            WHERE "status" = 'OPEN'
            ORDER BY "createdAt" ASC
            LIMIT 40
        `;
    }

    async markBuyItemDone(id: string, doneBy: string): Promise<boolean> {
        await this.ensureTables();
        const updated = await this.prisma.$executeRaw`
            UPDATE "TelegramBuyItem"
            SET "status" = 'DONE', "doneBy" = ${doneBy.slice(0, 60)}, "doneAt" = NOW()
            WHERE "id" = ${id} AND "status" = 'OPEN'
        `;
        return Number(updated) > 0;
    }

    async createReminder(input: {
        text: string;
        createdBy: string;
        scheduleType: ReminderScheduleType;
        dayOfWeek: number | null;
        hour: number;
        minute: number;
        nextRunAt: Date;
    }): Promise<TelegramReminderRow> {
        await this.ensureTables();
        const id = randomUUID().slice(0, 8);
        await this.prisma.$executeRaw`
            INSERT INTO "TelegramReminder"
                ("id", "text", "createdBy", "scheduleType", "dayOfWeek", "hour", "minute", "nextRunAt", "isActive", "createdAt")
            VALUES
                (${id}, ${input.text.slice(0, 250)}, ${input.createdBy.slice(0, 60)}, ${input.scheduleType}, ${input.dayOfWeek}, ${input.hour}, ${input.minute}, ${input.nextRunAt}, TRUE, NOW())
        `;
        return {
            id,
            text: input.text.slice(0, 250),
            createdBy: input.createdBy.slice(0, 60),
            scheduleType: input.scheduleType,
            dayOfWeek: input.dayOfWeek,
            hour: input.hour,
            minute: input.minute,
            nextRunAt: input.nextRunAt,
            lastRunAt: null,
            isActive: true,
            createdAt: new Date(),
        };
    }

    async listActiveReminders(): Promise<TelegramReminderRow[]> {
        await this.ensureTables();
        return this.prisma.$queryRaw<TelegramReminderRow[]>`
            SELECT "id", "text", "createdBy", "scheduleType", "dayOfWeek", "hour", "minute", "nextRunAt", "lastRunAt", "isActive", "createdAt"
            FROM "TelegramReminder"
            WHERE "isActive" = TRUE
            ORDER BY "nextRunAt" ASC
            LIMIT 30
        `;
    }

    async deleteReminder(id: string): Promise<boolean> {
        await this.ensureTables();
        const updated = await this.prisma.$executeRaw`
            UPDATE "TelegramReminder"
            SET "isActive" = FALSE
            WHERE "id" = ${id} AND "isActive" = TRUE
        `;
        return Number(updated) > 0;
    }

    async getDueReminders(now: Date = new Date()): Promise<TelegramReminderRow[]> {
        await this.ensureTables();
        return this.prisma.$queryRaw<TelegramReminderRow[]>`
            SELECT "id", "text", "createdBy", "scheduleType", "dayOfWeek", "hour", "minute", "nextRunAt", "lastRunAt", "isActive", "createdAt"
            FROM "TelegramReminder"
            WHERE "isActive" = TRUE AND "nextRunAt" <= ${now}
            ORDER BY "nextRunAt" ASC
            LIMIT 20
        `;
    }

    async advanceOrCompleteReminder(rem: TelegramReminderRow, now: Date = new Date()) {
        await this.ensureTables();
        if (rem.scheduleType === 'ONCE') {
            await this.prisma.$executeRaw`
                UPDATE "TelegramReminder"
                SET "isActive" = FALSE, "lastRunAt" = ${now}
                WHERE "id" = ${rem.id}
            `;
            return;
        }
        const nextRunAt = computeNextRun(rem.scheduleType, rem.dayOfWeek, rem.hour, rem.minute, now);
        await this.prisma.$executeRaw`
            UPDATE "TelegramReminder"
            SET "nextRunAt" = ${nextRunAt}, "lastRunAt" = ${now}
            WHERE "id" = ${rem.id}
        `;
    }

    /**
     * Reclama atómicamente una clave diaria (ej. 'nightly_summary' para '2026-12-30')
     * para garantizar que un cron diario no se envíe dos veces si Render reinicia.
     */
    async claimDailySlot(key: string, dateKey: string): Promise<boolean> {
        await this.ensureTables();
        const inserted = await this.prisma.$executeRaw`
            INSERT INTO "TelegramMeta" ("key", "value", "updatedAt")
            VALUES (${key}, ${dateKey}, NOW())
            ON CONFLICT ("key") DO NOTHING
        `;
        if (Number(inserted) > 0) return true;

        const updated = await this.prisma.$executeRaw`
            UPDATE "TelegramMeta"
            SET "value" = ${dateKey}, "updatedAt" = NOW()
            WHERE "key" = ${key} AND "value" <> ${dateKey}
        `;
        return Number(updated) > 0;
    }
}
