import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from './config.js';
import type { DbPool } from './db/pool.js';
import type { AuthService } from './services/authService.js';
import type { PolicyService } from './services/policyService.js';
import type { NoticeService } from './services/noticeService.js';
import type { BugService } from './services/bugService.js';
import type { AssetService } from './services/assetService.js';
import type { OtaService } from './services/otaService.js';
import type { TaskEngine } from './services/taskEngine.js';
import type { StatsService } from './services/statsService.js';
import type { EvalService } from './services/evalService.js';
import type { SettingsService } from './services/settingsService.js';
import type { WsGateway } from './services/wsGateway.js';
import type { PluginService } from './services/pluginService.js';
import type { AgentRuntimeService } from './services/agentRuntimeService.js';

export interface AppContext {
  config: AppConfig;
  pool: DbPool;
  log: FastifyBaseLogger;
  auth: AuthService;
  policies: PolicyService;
  notices: NoticeService;
  bugs: BugService;
  assets: AssetService;
  ota: OtaService;
  tasks: TaskEngine;
  stats: StatsService;
  evals: EvalService;
  settings: SettingsService;
  plugins: PluginService;
  agentRuntime: AgentRuntimeService;
  ws: WsGateway;
}
