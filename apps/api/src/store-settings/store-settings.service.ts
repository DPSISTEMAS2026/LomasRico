import { BadRequestException, Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { WEEK_DAYS, isWebOrdersEnabledFromEnv, normalizeHHMM, parseScheduleString, storeStatus } from '../config/flags';
import { TelegramNotifierService } from '../telegram/telegram-notifier.service';

const SETTINGS_ID = 'default';

export const WEB_DELIVERY_PAUSED_MESSAGE =
  'No tenemos reparto hasta dentro de unas horas. Puedes retirar en el local. Muchas gracias.';

export type ScheduleDayInput = {
  day: number;
  enabled: boolean;
  opensAt?: string;
  closesAt?: string;
};

export type StoreSettingsDto = {
  webOrdersEnabled: boolean;
  webDeliveryEnabled: boolean;
  webHours: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  status: ReturnType<typeof storeStatus> & { ordersEnabled: boolean; deliveryEnabled: boolean; envKillSwitch: boolean };
};

@Injectable()
export class StoreSettingsService implements OnModuleInit {
  private cache: { webOrdersEnabled: boolean; webDeliveryEnabled: boolean; webHours: string | null } | null = null;

  constructor(
    private prisma: PrismaService,
    @Optional() private telegram?: TelegramNotifierService,
  ) {}

  async onModuleInit() {
    await this.ensureRow();
    await this.refreshCache();
  }

  private async ensureRow() {
    await (this.prisma as any).storeSettings.upsert({
      where: { id: SETTINGS_ID },
      create: { id: SETTINGS_ID, webOrdersEnabled: true, webDeliveryEnabled: true, webHours: null },
      update: {},
    });
  }

  private async refreshCache() {
    const row = await (this.prisma as any).storeSettings.findUnique({ where: { id: SETTINGS_ID } });
    this.cache = {
      webOrdersEnabled: row?.webOrdersEnabled !== false,
      webDeliveryEnabled: row?.webDeliveryEnabled !== false,
      webHours: row?.webHours ?? null,
    };
  }

  private async cached() {
    if (!this.cache) await this.refreshCache();
    return this.cache!;
  }

  /** Env false siempre gana; si env true, manda el panel (DB). */
  async isWebOrdersEnabled(): Promise<boolean> {
    if (!isWebOrdersEnabledFromEnv()) return false;
    const c = await this.cached();
    return c.webOrdersEnabled;
  }

  async isWebDeliveryEnabled(): Promise<boolean> {
    const c = await this.cached();
    return c.webDeliveryEnabled;
  }

  async getWebHours(): Promise<string | null> {
    const c = await this.cached();
    return c.webHours;
  }

  async getStatus(now = new Date()) {
    const c = await this.cached();
    const hours = storeStatus(now, c.webHours);
    const ordersEnabled = await this.isWebOrdersEnabled();
    const deliveryEnabled = await this.isWebDeliveryEnabled();
    return { ...hours, ordersEnabled, deliveryEnabled, envKillSwitch: !isWebOrdersEnabledFromEnv() };
  }

  private async resolveActorLabel(raw?: string | null): Promise<string | null> {
    if (!raw) return null;
    if (/^[0-9a-f-]{32,36}$/i.test(raw)) {
      const u = await (this.prisma as any).user
        .findUnique({ where: { id: raw }, select: { name: true, email: true } })
        .catch(() => null);
      return u?.name || u?.email || raw;
    }
    return raw;
  }

  async getAdmin(): Promise<StoreSettingsDto> {
    await this.ensureRow();
    const row = await (this.prisma as any).storeSettings.findUnique({ where: { id: SETTINGS_ID } });
    const status = await this.getStatus();
    const updatedBy = await this.resolveActorLabel(row?.updatedBy ?? null);
    return {
      webOrdersEnabled: row?.webOrdersEnabled !== false,
      webDeliveryEnabled: row?.webDeliveryEnabled !== false,
      webHours: row?.webHours ?? null,
      updatedAt: row?.updatedAt ? new Date(row.updatedAt).toISOString() : null,
      updatedBy,
      status,
    };
  }

  async update(
    input: {
      webOrdersEnabled?: boolean;
      webDeliveryEnabled?: boolean;
      webHours?: string | null;
      scheduleDays?: ScheduleDayInput[];
    },
    updatedBy?: string,
  ) {
    const data: Record<string, unknown> = {};
    if (typeof input.webOrdersEnabled === 'boolean') data.webOrdersEnabled = input.webOrdersEnabled;
    if (typeof input.webDeliveryEnabled === 'boolean') data.webDeliveryEnabled = input.webDeliveryEnabled;

    if (Array.isArray(input.scheduleDays)) {
      const byDay = new Map<number, ScheduleDayInput>();
      for (const entry of input.scheduleDays) {
        const d = Number(entry?.day);
        if (!Number.isInteger(d) || d < 0 || d > 6) {
          throw new BadRequestException('Día inválido en el horario');
        }
        byDay.set(d, entry);
      }

      const parts: string[] = [];
      let enabledCount = 0;
      for (const { day, label } of WEEK_DAYS) {
        const slot = byDay.get(day);
        if (!slot || slot.enabled === false) {
          parts.push(`${day}:closed`);
          continue;
        }
        const opensAt = normalizeHHMM(slot.opensAt || '');
        const closesAt = normalizeHHMM(slot.closesAt || '');
        if (!opensAt || !closesAt) {
          throw new BadRequestException(`Horario inválido para ${label}. Usa formato HH:MM`);
        }
        enabledCount += 1;
        parts.push(`${day}:${opensAt}-${closesAt}`);
      }
      if (enabledCount === 0) {
        throw new BadRequestException('Activa al menos un día, o usa "Cerrar pedidos web" para pausar toda la tienda.');
      }
      data.webHours = parts.join(';');
    } else if (input.webHours !== undefined) {
      const raw = input.webHours === null || input.webHours === '' ? null : String(input.webHours).trim();
      if (raw && !parseScheduleString(raw)) {
        throw new BadRequestException('Horario inválido. Usa formato 11:00-22:00 o por día (1:11:30-22:00;...)');
      }
      data.webHours = raw;
    }

    const prev = await this.cached();

    if (updatedBy) data.updatedBy = updatedBy;

    await (this.prisma as any).storeSettings.update({
      where: { id: SETTINGS_ID },
      data,
    });
    await this.refreshCache();

    const admin = await this.getAdmin();
    const changed =
      prev.webOrdersEnabled !== admin.webOrdersEnabled ||
      prev.webDeliveryEnabled !== admin.webDeliveryEnabled ||
      (prev.webHours || '') !== (admin.webHours || '');

    if (changed && this.telegram?.isReady()) {
      const actorLabel = await this.resolveActorLabel(updatedBy || admin.updatedBy || null);
      void this.telegram.notifyStoreSettingsChanged({
        prevOrdersEnabled: prev.webOrdersEnabled,
        prevDeliveryEnabled: prev.webDeliveryEnabled,
        prevHours: prev.webHours,
        webOrdersEnabled: admin.webOrdersEnabled,
        webDeliveryEnabled: admin.webDeliveryEnabled,
        webHours: admin.webHours,
        updatedBy: actorLabel,
      });
    }

    return admin;
  }
}
