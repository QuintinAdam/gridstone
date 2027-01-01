export const SERVER_PACKAGE_VERSION = '0.1.0';

export {
  type GridstoneServerInstance,
  type GridstoneServerOptions,
  SERVER_VERSION,
  createGridstoneServer,
} from './app.js';
export {
  type AuthContext,
  AuthManager,
  type DaemonLockData,
  DEFAULT_SESSION_TTL_MS,
  MAX_PAIRING_FAILURE_BUCKETS,
  PAIRING_CODE_TTL_MS,
  PAIRING_RATE_LIMIT_MAX_FAILS,
  PAIRING_RATE_LIMIT_WINDOW_MS,
  type PairingCodeResult,
  type PairingExchangeResult,
  SESSION_COOKIE_NAME,
  WS_TICKET_TTL_MS,
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  formatHttpUrl,
  getDaemonLockPath,
  getTailscaleIp,
  isHostAllowed,
  isOriginAllowed,
  isTailscaleIpv4,
  readDaemonLock,
  removeDaemonLock,
  writeDaemonLock,
} from './auth.js';
export {
  type ActiveRunHandle,
  BadRequestError,
  ConflictError,
  type DailyCostPoint,
  type ForkRunInput,
  GridstoneOrchestrator,
  type LaunchRunInput,
  NotFoundError,
  type OrchestratorOptions,
} from './orchestrator.js';
export {
  WS_HEARTBEAT_INTERVAL_MS,
  WS_MAX_BUFFERED_BYTES,
  WS_PATH,
  WS_REPLAY_GAP_LIMIT,
  WsHub,
  type WsHubOptions,
} from './ws-hub.js';
