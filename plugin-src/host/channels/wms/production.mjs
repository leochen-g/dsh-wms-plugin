import { unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { WmsConfigStore, resolveAccountSettings } from '../../../../src/channels/wms/config.mjs';
import { HarnessClient } from '../../../../src/channels/wms/harness-client.mjs';
import { WmsStateStore } from '../../../../src/channels/wms/state-store.mjs';
import { WmsController } from '../../../../src/channels/wms/wms-controller.mjs';
import { WmsRuntime } from '../../../../src/channels/wms/wms-runtime.mjs';
import { getImageInputSettingsStore } from '../../../../src/channels/shared/image-input-settings-store.mjs';
import {
  BotWorkspaceStore,
  createBotWorkspaceScope,
  createWorkspaceAwareController,
} from '../../../../src/channels/shared/bot-workspace-store.mjs';
import { prepareBotWorkspace } from '../../../../src/channels/shared/default-workspace.mjs';
import { listAgentPresetCatalog } from '../../../../src/channels/shared/agent-preset.mjs';
import { listModelCatalog } from '../../../../src/channels/shared/model-setting.mjs';
import { createDeliveryAdapter } from '../../delivery-adapter.mjs';
import { createAnnouncedStateStore, createBindingAnnouncer } from '../shared/binding-events.mjs';
import { createConnectionSupervisor } from './connection-supervisor.mjs';
import { createHarnessCommandExecutor } from '../../harness-command-executor.mjs';
import { harnessConnection } from '../../harness-connection.mjs';
import { createHarnessSessionExecutors } from '../../harness-session-coordinator.mjs';
import {
  accessPolicyProvider,
  initialAccessPolicyFor,
} from '../shared/access-policy-production.mjs';

export function wmsPluginPaths(config = {}) {
  const dshHome = resolve(config.dshHome ?? process.env.DSH_HOME ?? join(homedir(), '.dsh'));
  const root = resolve(config.dataDir ?? join(dshHome, 'integrations', 'dsh-wms'));
  return {
    root,
    config: resolve(config.configPath ?? join(root, 'config.json')),
    accounts: resolve(config.accountsDir ?? join(root, 'accounts')),
    workspaces: resolve(config.workspacesPath ?? join(root, 'workspaces.json')),
  };
}

export async function createProductionController(ctx, config = {}, internals = {}) {
  const connection = harnessConnection(ctx, config, { competitiveApprovals: true });

  const ConfigStore = internals.ConfigStore ?? WmsConfigStore;
  const StateStore = internals.StateStore ?? WmsStateStore;
  const Harness = internals.HarnessClient ?? HarnessClient;
  const Controller = internals.Controller ?? WmsController;
  const Runtime = internals.Runtime ?? WmsRuntime;
  const createSupervisor = internals.createConnectionSupervisor ?? createConnectionSupervisor;
  const logger = typeof ctx.logger === 'function'
    ? ctx.logger('dsh-wms')
    : (ctx.logger ?? console);
  const agentPresetCatalog = () => listAgentPresetCatalog(ctx);
  const paths = wmsPluginPaths(config);
  const configStore = await new ConfigStore(paths.config).load();
  const accountSettings = () => resolveAccountSettings({
    pluginConfig: config,
    storedAccounts: configStore.list(),
    env: process.env,
  });
  const { defaultWorkspace, ungroupedWorkspace } = await prepareBotWorkspace(config);
  const WorkspaceStore = internals.WorkspaceStore ?? BotWorkspaceStore;
  const workspaces = internals.workspaces
    ?? await new WorkspaceStore(paths.workspaces, {
      defaultWorkspace,
      ungroupedWorkspace,
      groupByAgentPreset: config.groupByAgentPreset,
    }).load();
  const initialAccounts = accountSettings();
  await workspaces.reconcile(initialAccounts.map((account) => account.name));
  await Promise.all(initialAccounts.map((account) => workspaces.ensure(account.name, {
    defaultAgentPreset: config.agentPreset,
    initialAccessPolicy: initialAccessPolicyFor('wms', account),
  })));
  const stateStores = new Map();
  const statePath = (botId) => resolve(paths.accounts, botId, 'state.json');
  const announcer = createBindingAnnouncer({
    channel: 'wms',
    emit: (event, payload) => ctx.emit(event, payload),
    authorsOf: (botId) => (typeof stateStores.get(botId)?.snapshot === 'function'
      ? stateStores.get(botId).snapshot()?.authors ?? null
      : null),
  });
  const { stateFor, stateForSync, prime, forget } = createAnnouncedStateStore({
    announcer,
    StateStore,
    statePath,
    states: stateStores,
    logger,
  });
  await prime(initialAccounts.map((account) => account.name));
  const commandExecutor = createHarnessCommandExecutor(ctx, internals.commandExecutor);
  const { controlExecutor, sessionMaintenanceExecutor, fileIngressExecutor } = createHarnessSessionExecutors(ctx, {
    controlExecutor: internals.controlExecutor,
    sessionMaintenanceExecutor: internals.sessionMaintenanceExecutor,
    fileIngressExecutor: internals.fileIngressExecutor,
  });
  const harness = new Harness({
    ...connection,
    workspace: defaultWorkspace,
    ungroupedWorkspace,
    autostart: false,
    dshBin: config.dshBin ?? 'dsh',
    ...(commandExecutor ? { commandExecutor } : {}),
    ...(controlExecutor ? { controlExecutor } : {}),
    ...(sessionMaintenanceExecutor ? { sessionMaintenanceExecutor } : {}),
    ...(fileIngressExecutor ? { fileIngressExecutor } : {}),
    imageInputPolicy: () => getImageInputSettingsStore(config).get(),
  });
  const modelCatalog = (options) => listModelCatalog(harness, options);
  const coreController = new Controller({
    accounts: accountSettings,
    logger,
    saveAccount: async (payload) => {
      const current = configStore.get(payload.name) ?? {};
      return configStore.upsert({ ...current, ...payload });
    },
    removeAccount: async (name) => configStore.remove(name),
    createRuntime: async (account) => {
      const state = await stateFor(account.name);
      await workspaces.ensure(account.name, {
        defaultAgentPreset: config.agentPreset,
        initialAccessPolicy: initialAccessPolicyFor('wms', account),
      });
      const workspaceScope = createBotWorkspaceScope(harness, {
        dsBot: config.deliveryService?.dsBot,
        botId: account.name,
        workspaces,
        state,
        agentPresetCatalog,
      });
      return new Runtime({
        config: account,
        harness: workspaceScope.harness,
        state: workspaceScope.state,
        contextEnhancement: { botId: account.name, getSettings: () => workspaces.contextEnhancementFor(account.name) },
        accessPolicy: accessPolicyProvider(workspaces, account.name, {
          channel: 'wms',
          config: account,
        }),
        replyTimeoutMs: config.replyTimeoutMs ?? account.replyTimeoutMs ?? 600_000,
        logger: {
          error: (...args) => logger.error?.(`[${account.name}]`, ...args),
          warn: (...args) => logger.warn?.(`[${account.name}]`, ...args),
          info: (...args) => logger.info?.(`[${account.name}]`, ...args),
          debug: (...args) => logger.debug?.(`[${account.name}]`, ...args),
        },
        ...(internals.fetchImpl ? { fetchImpl: internals.fetchImpl } : {}),
        ...(internals.mqttConnect ? { mqttConnect: internals.mqttConnect } : {}),
      });
    },
    deleteState: async ({ botId }) => {
      const state = stateForSync(botId);
      forget(botId);
      if (state && typeof state.remove === 'function') {
        await state.remove();
      } else {
        try {
          await unlink(statePath(botId));
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
        }
      }
    },
  });
  const workspaceController = createWorkspaceAwareController(coreController, {
    harness,
    workspaces,
    stateFor,
    agentPresetCatalog,
    modelCatalog,
  });
  const supervisor = createSupervisor({
    controller: workspaceController,
    harness,
    logger,
    retryDelaysMs: config.retryDelaysMs,
    healthyIntervalMs: config.healthyIntervalMs,
  }).start();
  return {
    controller: workspaceController,
    deliveryAdapter: createDeliveryAdapter({
      dsBot: config.deliveryService?.dsBot,
      channel: 'wms',
      workspaces,
      coreController,
      stateFor,
      stateForSync,
    }),
    ready: supervisor.ready,
    async close() {
      try {
        await supervisor.close();
        await workspaceController.close();
      } finally {
        harness.stopManagedProcess();
      }
    },
  };
}
