import { registerManagementRpc } from '../../../management-rpc.mjs';
import { resolveRpcAuthority } from '../../rpc-authority.mjs';
import {
  connectionTestTargetUnavailable,
  publicConnectionTestResult,
} from '../../../../src/channels/shared/connection-test.mjs';

export const WMS_RPC_CHANNEL = '/wms';
export const WMS_ENDPOINTS = Object.freeze({
  status: 'connection.status',
  addBot: 'bot.add',
  reconnectBot: 'bot.reconnect',
  deleteBot: 'bot.delete',
});
export const WMS_RPC_ENDPOINTS = Object.freeze(Object.values(WMS_ENDPOINTS));

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(value);
}

function failure(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function createWmsRpcHandler(controller, { logger = console, diagnostics = null } = {}) {
  return async (endpoint, payload = {}, signal) => {
    const cancelled = () => ({
      ok: false,
      error: { code: 'cancelled', message: 'The request was cancelled.', details: {} },
    });
    if (signal?.aborted) return cancelled();
    try {
      let value;
      if (endpoint === WMS_ENDPOINTS.status) {
        value = await controller.status();
      } else if (endpoint === WMS_ENDPOINTS.addBot) {
        if (!isRecord(payload)) throw failure('invalid-payload', '请求格式错误。');
        const name = payload.botId ?? payload.name ?? 'default';
        if (!validId(name)) throw failure('invalid-bot-id', '账号名只能包含字母、数字、下划线和短横线（最多 32 个字符）。');
        if (typeof payload.apiKey !== 'string' || !payload.apiKey.trim()) {
          throw failure('invalid-api-key', '请填写微秘书 API Key。');
        }
        value = await controller.addBot({ ...payload, name });
      } else if (endpoint === WMS_ENDPOINTS.reconnectBot) {
        if (!isRecord(payload) || !validId(payload.botId)) {
          throw failure('invalid-bot-id', 'bot.reconnect requires a botId.');
        }
        value = await controller.reconnectBot(payload.botId, { sendTest: payload.sendTest === true });
      } else if (endpoint === WMS_ENDPOINTS.deleteBot) {
        if (!isRecord(payload) || !validId(payload.botId) || payload.confirm !== true) {
          throw failure('confirmation-required', 'bot.delete requires a botId and confirm=true.');
        }
        value = await controller.deleteBot(payload.botId, { confirm: true });
      } else {
        throw failure('unknown-endpoint', `Unknown WMS endpoint: ${endpoint}`);
      }
      return signal?.aborted ? cancelled() : { ok: true, value };
    } catch (error) {
      logger.warn?.(`[dsh-wms] RPC ${endpoint} failed:`, error?.message ?? error);
      if (diagnostics?.report) {
        return { ok: false, error: diagnostics.report(error, { operation: endpoint }).publicError };
      }
      return {
        ok: false,
        error: {
          code: error?.code ?? 'wms-rpc-failed',
          message: error?.message ?? String(error),
          details: {},
        },
      };
    }
  };
}

export function installWmsRpc(ctx, controller, options = {}, authority) {
  return registerManagementRpc(
    ctx,
    WMS_RPC_CHANNEL,
    createWmsRpcHandler(controller, options),
    { authority: resolveRpcAuthority(authority) },
  );
}

export {
  connectionTestTargetUnavailable,
  publicConnectionTestResult,
};
