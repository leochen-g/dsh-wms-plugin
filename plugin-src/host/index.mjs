import { apply as applyWms } from './channels/wms/index.mjs';

export const name = 'dsh-wms-host';
export const inject = ['connection', 'credentials', 'typertGateway'];

export async function apply(ctx, config = {}) {
  return applyWms(ctx, config?.wms ? { ...config, ...config.wms } : config);
}

export function createWmsHostPlugin(config) {
  return Object.freeze({ name, inject, apply: (ctx) => apply(ctx, config) });
}
