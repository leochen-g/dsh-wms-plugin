import { createProductionController } from './production.mjs';
import { createWmsRpcHandler, installWmsRpc, WMS_RPC_CHANNEL } from './rpc.mjs';
import { installProductionChannel } from '../shared/startup.mjs';
import { publicChannelStartupError } from '../shared/startup-error.mjs';

export const name = 'dsh-wms-host';
export const inject = ['connection', 'credentials', 'typertGateway'];

export async function apply(ctx, config = {}) {
  const logger = typeof ctx.logger === 'function' ? ctx.logger('dsh-wms') : (ctx.logger ?? console);
  const rpcOptions = { ...config.rpcOptions, logger };
  if (config?.controller) {
    return installWmsRpc(ctx, config.controller, rpcOptions, config.rpcAuthority);
  }

  return installProductionChannel(ctx, config, {
    channel: 'wms',
    rpcChannel: WMS_RPC_CHANNEL,
    createProduction: () => createProductionController(ctx, config, config.internals ?? {}),
    createHandler: (controller) => createWmsRpcHandler(controller, rpcOptions),
    reportStartupError: (error, warning) => {
      if (warning) logger.warn?.('[dsh-wms] startup cleanup failed:', error?.message ?? error);
      return publicChannelStartupError('wms', error);
    },
  });
}

export function createWmsHostPlugin(config) {
  return Object.freeze({ name, inject, apply: (ctx) => apply(ctx, config) });
}

export { createProductionController, wmsPluginPaths } from './production.mjs';
export { createConnectionSupervisor, ConnectionSupervisor } from './connection-supervisor.mjs';
export {
  WMS_ENDPOINTS,
  WMS_RPC_CHANNEL,
  WMS_RPC_ENDPOINTS,
  createWmsRpcHandler,
  installWmsRpc,
} from './rpc.mjs';
export { WmsController } from '../../../../src/channels/wms/wms-controller.mjs';
export { WmsRuntime } from '../../../../src/channels/wms/wms-runtime.mjs';
