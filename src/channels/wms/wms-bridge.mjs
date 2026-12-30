import { TextHarnessBridge, createTextBridgeStatus } from '../shared/text-harness-bridge.mjs';

export const WMS_DESCRIPTOR = Object.freeze({
  key: 'wms',
  label: '微秘书',
  connectionLabel: ' 微秘书 MQTT',
  // 微秘书没有表情回应；字段保留以与共享描述符对齐。
  reactions: Object.freeze({ processing: '', success: '', error: '' }),
});

export class WmsHarnessBridge extends TextHarnessBridge {
  constructor(options) {
    super({ ...options, descriptor: WMS_DESCRIPTOR });
  }
}

export { createTextBridgeStatus as createWmsBridgeStatus };
