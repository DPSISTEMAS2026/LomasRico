/**
 * Módulos en pausa (cotización salón). El código sigue; no se muestran.
 * Reactivar: quitar el id de PAUSED_MODULES.
 * En entorno local se puede previsualizar Inventario con NEXT_PUBLIC_INVENTORY_PREVIEW=true.
 */
const INVENTORY_PREVIEW = process.env.NEXT_PUBLIC_INVENTORY_PREVIEW === 'true';

export const PAUSED_MODULES = [
  ...(INVENTORY_PREVIEW ? [] : ['inventory']),
  'whatsapp',
  'banners',
] as const;

export const SHOW_POS_DELIVERY = false;

export function isModulePaused(moduleId: string): boolean {
  return (PAUSED_MODULES as readonly string[]).includes(moduleId);
}
