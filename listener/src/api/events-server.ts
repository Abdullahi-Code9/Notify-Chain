import http from 'http';
import * as StellarSDK from '@stellar/stellar-sdk';
export { getAppVersion } from '../utils/app-version';
import { APP_VERSION } from '../utils/app-version';
import { eventRegistry } from '../store/event-registry';
import { preferenceStore } from '../store/preference-store';
import { PreferencesUpdateInput } from '../types/preferences';
import { NotificationAPI } from '../services/notification-api';
import { ApiCredentialService } from '../services/api-credential-service';
import { handleCredentialRoutes } from './credentials-api';
import { authorizeRequest, principalClientId, type AuthPrincipal } from './api-key-auth';
import {
  DestinationNotFoundError,
  DestinationOwnershipError,
  DestinationService,
  DestinationValidationError,
} from '../services/destination-service';
import { handleDestinationRoutes, resolveDestinationOwnerId } from './destinations-api';
import { authorizeRequest, type AuthPrincipal } from './api-key-auth';
import { NotificationType } from '../types/scheduled-notification';
import { ScheduleValidationError, toScheduleValidationResponse } from '../services/schedule-validator';
import {
  formatInTimezone,
  InvalidTimezoneError,
  parseExecuteAtWithTimezone,
} from '../utils/timezone';
import logger from '../utils/logger';
import { generateRequestId, resolveCorrelationId } from '../utils/request-id';
import { TemplateService } from '../services/template-service';
import { handleTemplateRoutes } from './template-routes';
import { sendOk, sendErr, sendJson, ErrorCode } from '../utils/response';
import { normalizePaginationParams } from '../utils/pagination';
import {
  handleApiError,
  handleOperationalError,
  handleQueryTimeout,
  ApiError,
} from './error-handler';
import { applyRequestIdMiddleware } from '../middleware/request-id';
import { validateContentType, getMimeType } from '../middleware/content-type';
import { NotificationHistoryService } from '../services/notification-history';
import { SearchSuggestionService } from '../services/search-suggestion';
import { NotificationSearchService } from '../services/notification-search-service';
import { collectRawBody, verifyWebhookRequest } from '../services/webhook-verifier';
import {
  IdempotencyKeyService,
  IdempotencyKeyReuseError,
} from '../services/idempotency-key-service';
import { WebhookReplayCache } from '../services/webhook-replay-cache';
import { WebhookSecret, RateLimitConfig, ContractConfig } from '../types';
import { DeliveryReceiptStatus } from '../types/delivery-receipt';
import { RateLimiter } from './rate-limiter';
import { authenticateApiKey, API_KEY_AUTH_MESSAGES } from './api-key-auth';
import {
  normaliseApiPath,
  applyVersionHeaders,
  buildVersionCatalog,
} from './api-version-registry';
import { getDatabase } from '../database/database';
import {
  ApiIdempotencyService,
  InMemoryApiIdempotencyStore,
  idempotencyScopeFor,
  type StoredApiResponse,
} from '../services/api-idempotency-service';
import {
  EVENT_LATENCY_DIAGNOSTICS_PATH,
  getEventLatencyDiagnostics,
  writeDiagnostics,
  type PersistedTimingsReader,
} from './event-latency-diagnostics';
import { eventLatencyStore } from '../services/event-latency-tracker';
import { ok, err as errEnvelope } from '../utils/response';
import {
  getNotificationAnalyticsAggregator,
  NotificationAnalyticsAggregator,
} from '../services/notification-analytics-aggregator';
import { NotificationTemplateService } from '../services/notification-template-service';
import {
  TemplateNotFoundError,
  TemplateValidationError,
} from '../services/notification-template-repository';
import { TemplateRenderError } from '../services/notification-template-service';
import {
  parseTemplateUpdateBody,
  resolveRequestActor,
  serializeAuditRecord,
  serializeTemplate,
} from './template-api';
import { CreateNotificationTemplateInput } from '../types/notification-template';
import { BatchValidationService } from '../services/batch-validation-service';
import { handleArchiveRequest } from './archive-api';
import { handleBackfillRequest } from './backfill-api';
import type { LedgerRangeBackfillController } from '../services/ledger-range-backfill';
import { handleDeliveryMetricsRequest } from './delivery-metrics-api';
import { ArchiveStore } from '../services/archive-store';
import { ArchiveService } from '../services/archive-service';
import { NotificationMetricsStore } from '../services/notification-metrics-store';
import { NotificationHealthMonitor } from '../services/notification-health-monitor';
import { getJobMonitor } from '../services/job-monitor';
import { NotificationImportService } from '../services/notification-import-service';
import { DeliveryReceiptRepository } from '../services/delivery-receipt-repository';
import { DataExportService } from '../services/data-export-service';
import { SecurityAuditService } from '../services/security-audit';
import { validatePayload, Schemas } from '../middleware/request-validator';
import { parseLedgerRangeParams } from '../utils/ledger-range-validator';
import { ValidationError, validationErrorBody, isValidStellarContractId } from '../utils/validation';
import { ResponseTimeMiddleware } from '../middleware/response-time';
import { addSecurityHeaders } from '../middleware/security-headers';
import { DEFAULT_MAX_BODY_BYTES, enforceBodyLimit } from '../middleware/body-limit';
import { resolveRequestPolicy } from '../middleware/request-policy';
import { validateRequestFraming } from '../middleware/request-framing';
import { sanitizeUrl } from '../utils/logger';
import { sanitizeCredentials } from '../utils/credential-sanitizer';
import { DiscordNotificationProvider } from '../services/providers/discord-provider';
import { WebhookNotificationProvider } from '../services/providers/webhook-provider';
import { ProviderHealthResult } from '../types/provider-capabilities';
import { EVENT_STREAM_PATH, handleEventStream } from './event-stream';
import { resolveLocalDateTime } from '../services/local-schedule';
import { redactSensitiveFields } from '../utils/redact';

export interface EventsServerOptions {
  port: number;
  corsOrigin?: string;
  isProduction?: boolean;
  stellarRpcUrl: string;
  stellarNetwork?: string;
  stellarNetworkPassphrase?: string;
  contractAddresses?: ContractConfig[];
  discordWebhookUrl?: string;
  webhookSecrets?: WebhookSecret[];
  apiKeys?: Array<{ key: string; name?: string }>;
  notificationAPI?: NotificationAPI | null;
  credentialService?: ApiCredentialService | null;
  destinationService?: DestinationService | null;
  requireDestinationAuth?: boolean;
  /** Idempotency-Key replay protection for mutating endpoints (webhooks, schedule). */
  idempotencyService?: IdempotencyKeyService | null;
  /**
   * Generic Idempotency-Key handling for event-management mutations such as
   * schedule cancellation (issue #1114). Defaults to a process-local store.
   */
  apiIdempotencyService?: ApiIdempotencyService | null;
  /** Reads persisted stage timings for the latency diagnostics endpoint (#1120). */
  eventTimingsReader?: PersistedTimingsReader | null;
  templateService?: NotificationTemplateService | null;
  /** Scheduler-scoped template service, used to render templates for scheduled notifications. */
  schedulerTemplateService?: TemplateService | null;
  rateLimit?: RateLimitConfig;
  /**
   * Optional override for the analytics aggregator. Tests use this to inject
   * a controlled instance and reset state between cases. When omitted, the
   * process-wide default aggregator is used.
   */
  analyticsAggregator?: NotificationAnalyticsAggregator | null;
  /** Archive store for retrieval endpoints (optional). */
  archiveStore?: ArchiveStore | null;
  /** Archive service for the admin /run endpoint (optional). */
  archiveService?: ArchiveService | null;
  /**
   * Controller for operator-triggered historical backfills over an explicit
   * ledger range (#1165). Omitted or null leaves the admin routes as 404.
   */
  ledgerRangeBackfill?: LedgerRangeBackfillController | null;
  /** Persisted metrics snapshots for historical analytics (optional). */
  metricsStore?: NotificationMetricsStore | null;
  /** Maximum age of signed requests in seconds (default: 300 = 5 minutes). */
  signatureExpirationSeconds?: number;
  /**
   * Require `X-Webhook-Timestamp` on inbound webhooks (default: true).
   * Without it a captured request is signed over the bare body and remains
   * valid forever. Set to false only for legacy senders that cannot be changed.
   */
  requireWebhookTimestamp?: boolean;
  /**
   * Maximum number of recently accepted webhook signatures retained by the
   * replay cache (default: 10000).
   */
  webhookReplayCacheMaxEntries?: number;
  /** Shared HMAC secret for CSRF tokens in multi-instance deployments. */
  csrfSecret?: string;
  /** Optional health monitor — exposes its last report at GET /api/notifications/health. */
  healthMonitor?: NotificationHealthMonitor | null;
  /** Receipt repository for the notification delivery status endpoint. */
  deliveryReceiptRepository?: DeliveryReceiptRepository | null;
  /**
   * Requests slower than this threshold (ms) are logged at WARN level (#491).
   * Defaults to 1 000 ms.
   */
  slowRequestThresholdMs?: number;
  /**
   * Override the ResponseTimeMiddleware instance — primarily for testing.
   * When omitted a new instance is created using `slowRequestThresholdMs`.
   */
  responseTimeMiddleware?: ResponseTimeMiddleware | null;
  /**
   * Largest request body accepted, in bytes. Oversized requests get a 413 and
   * are never parsed. Defaults to {@link DEFAULT_MAX_BODY_BYTES}.
   */
  maxBodyBytes?: number;
  /** Maximum compressed request body size, in bytes. */
  maxCompressedBytes?: number;
  /** Maximum decompressed request body size, in bytes. */
  maxDecompressedBytes?: number;
  /** Optional DataExportService override for administrative exports (#850). */
  dataExportService?: DataExportService | null;
  /**
   * Optional SSE feed at GET /api/events/stream. Omitted or disabled leaves
   * that path as 404 so existing poll clients are unchanged.
   */
  eventStream?: { enabled: boolean; heartbeatMs?: number } | null;
}

type ServiceStatus = 'ok' | 'error' | 'not_configured';

interface ServiceHealth {
  status: ServiceStatus;
  latencyMs?: number;
  detail?: string;
}

interface HealthResponse {
  status: 'ok' | 'degraded' | 'error';
  /** Semver string sourced from listener/package.json, e.g. "1.0.0". */
  version: string;
  timestamp: string;
  uptimeSeconds: number;
  network: string;
  services: {
    stellarRpc: ServiceHealth;
    discord: ServiceHealth;
    database: ServiceHealth;
    eventRegistry: { status: ServiceStatus; eventCount: number };
  };
}

const HEALTH_TIMEOUT_MS = 5000;
const NETWORK_TIP_CACHE_TTL_MS = 2000;

type IndexingStatus = 'synced' | 'syncing' | 'degraded';

interface IndexingHealthResponse {
  status: IndexingStatus;
  timestamp: string;
  indexedLedger: number | null;
  networkTipLedger: number | null;
  ledgerLag: number | null;
  /**
   * Time since the last event was ingested into the in-memory registry.
   * This serves as a lightweight proxy for ingestion latency / pipeline stalls.
   */
  processingDelayMs: number | null;
  lastIngestedAt: string | null;
  detail?: string;
}

let cachedNetworkTip: { fetchedAt: number; ledger: number | null; errorDetail?: string } | null =
  null;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      const t = setTimeout(() => reject(new Error('Health check timed out')), ms);
      if (t && typeof (t as any).unref === 'function') (t as any).unref();
    }),
  ]);
}

export async function checkStellarRpc(rpcUrl: string): Promise<ServiceHealth> {
  const start = Date.now();
  try {
    const server = new StellarSDK.rpc.Server(rpcUrl);
    await withTimeout(server.getHealth(), HEALTH_TIMEOUT_MS);
    return { status: 'ok', latencyMs: Date.now() - start };
  } catch (err) {
    return {
      status: 'error',
      latencyMs: Date.now() - start,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function checkDiscord(webhookUrl: string): Promise<ServiceHealth> {
  const start = Date.now();
  try {
    const response = await withTimeout(fetch(webhookUrl, { method: 'GET' }), HEALTH_TIMEOUT_MS);
    if (response.ok) {
      return { status: 'ok', latencyMs: Date.now() - start };
    }
    return {
      status: 'error',
      latencyMs: Date.now() - start,
      detail: `HTTP ${response.status}`,
    };
  } catch (err) {
    return {
      status: 'error',
      latencyMs: Date.now() - start,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function checkDatabase(): Promise<ServiceHealth> {
  const start = Date.now();
  try {
    const db = getDatabase();
    if (!db.isConnected()) {
      return {
        status: 'error',
        latencyMs: Date.now() - start,
        detail: 'Database not initialized',
      };
    }
    await withTimeout(db.get('SELECT 1 AS ok'), HEALTH_TIMEOUT_MS);
    return { status: 'ok', latencyMs: Date.now() - start };
  } catch (err) {
    return {
      status: 'error',
      latencyMs: Date.now() - start,
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

async function getContractPauseStatus(
  contractAddress: string,
  stellarRpcUrl: string,
): Promise<{ paused: boolean; error?: string }> {
  try {
    const server = new StellarSDK.rpc.Server(stellarRpcUrl);
    const contract = new StellarSDK.Contract(contractAddress);

    // Create a dummy account for simulation (we don't need to actually sign anything)
    const dummyKeypair = StellarSDK.Keypair.random();
    const sourceAccount = await server.getAccount(dummyKeypair.publicKey()).catch(() => {
      // If the dummy account doesn't exist, we can still simulate
      return new StellarSDK.Account(dummyKeypair.publicKey(), '0');
    });

    const tx = new StellarSDK.TransactionBuilder(sourceAccount, {
      fee: StellarSDK.BASE_FEE,
      networkPassphrase: 'Test SDF Network ; September 2015', // We just need this for simulation
    })
      .addOperation(contract.call('get_paused_status'))
      .setTimeout(30)
      .build();

    const simulation = await server.simulateTransaction(tx);

    // Check if simulation was successful by looking for error property
    if ('error' in simulation && simulation.error) {
      const errorMsg =
        typeof simulation.error === 'object' && 'message' in simulation.error
          ? (simulation.error as any).message
          : 'Failed to simulate contract call';
      return {
        paused: false,
        error: errorMsg,
      };
    }

    // At this point, simulation is successful and has a result property
    const simResult = (simulation as any).result;
    const value = StellarSDK.scValToNative(simResult.retval);
    return { paused: !!value };
  } catch (err) {
    return {
      paused: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function buildStatusResponse(options: EventsServerOptions): Promise<{
  contracts: Array<{
    address: string;
    paused: boolean;
    error?: string;
  }>;
  timestamp: string;
}> {
  const contractStatuses = await Promise.all(
    (options.contractAddresses ?? []).map(async (contractConfig) => {
      const status = await getContractPauseStatus(contractConfig.address, options.stellarRpcUrl);
      return {
        address: contractConfig.address,
        ...status,
      };
    }),
  );

  return {
    timestamp: new Date().toISOString(),
    contracts: contractStatuses,
  };
}

async function fetchNetworkTipLedger(rpcUrl: string): Promise<{
  ledger: number | null;
  errorDetail?: string;
}> {
  if (cachedNetworkTip && Date.now() - cachedNetworkTip.fetchedAt < NETWORK_TIP_CACHE_TTL_MS) {
    return { ledger: cachedNetworkTip.ledger, errorDetail: cachedNetworkTip.errorDetail };
  }

  const start = Date.now();
  try {
    const server = new StellarSDK.rpc.Server(rpcUrl);

    // `getLatestLedger` is the most direct source of the current ledger/tip for Soroban RPC.
    // We keep extraction defensive to avoid hard-coupling to the SDK response shape.
    const latest: any = await withTimeout<any>(
      (server as any).getLatestLedger(),
      HEALTH_TIMEOUT_MS,
    );
    const ledger =
      typeof latest?.sequence === 'number'
        ? latest.sequence
        : typeof latest?.ledger === 'number'
          ? latest.ledger
          : typeof latest?.latestLedger === 'number'
            ? latest.latestLedger
            : null;

    cachedNetworkTip = { fetchedAt: Date.now(), ledger };
    return { ledger };
  } catch (err) {
    const errorDetail = err instanceof Error ? err.message : String(err);
    cachedNetworkTip = { fetchedAt: Date.now(), ledger: null, errorDetail };
    logger.warn('Failed to fetch network tip ledger', {
      rpcUrl,
      durationMs: Date.now() - start,
      errorDetail,
    });
    return { ledger: null, errorDetail };
  }
}

function deriveIndexingStatus(args: {
  indexedLedger: number | null;
  networkTipLedger: number | null;
  processingDelayMs: number | null;
}): { status: IndexingStatus; detail?: string } {
  const { indexedLedger, networkTipLedger, processingDelayMs } = args;

  if (networkTipLedger === null) {
    return { status: 'degraded', detail: 'Unable to resolve network tip ledger.' };
  }

  if (indexedLedger === null) {
    return { status: 'syncing', detail: 'No events ingested yet.' };
  }

  const ledgerLag = Math.max(0, networkTipLedger - indexedLedger);
  const delay = processingDelayMs ?? Number.POSITIVE_INFINITY;

  if (ledgerLag === 0 && delay <= 60_000) {
    return { status: 'synced' };
  }

  if (ledgerLag <= 5 && delay <= 5 * 60_000) {
    return { status: 'syncing', detail: `Behind by ${ledgerLag} ledger(s).` };
  }

  return {
    status: 'degraded',
    detail: `Behind by ${ledgerLag} ledger(s) and last ingestion was ${Math.round(
      delay / 1000,
    )}s ago.`,
  };
}

async function buildHealthResponse(options: EventsServerOptions): Promise<HealthResponse> {
  const [stellarRpc, discord, database] = await Promise.all([
    checkStellarRpc(options.stellarRpcUrl),
    options.discordWebhookUrl
      ? checkDiscord(options.discordWebhookUrl)
      : Promise.resolve<ServiceHealth>({ status: 'not_configured' }),
    checkDatabase(),
  ]);

  const eventRegistryHealth = {
    status: 'ok' as ServiceStatus,
    eventCount: eventRegistry.count(),
  };

  let overallStatus: HealthResponse['status'];
  if (stellarRpc.status === 'error' || database.status === 'error') {
    overallStatus = 'error';
  } else if (discord.status === 'error') {
    overallStatus = 'degraded';
  } else {
    overallStatus = 'ok';
  }

  return {
    status: overallStatus,
    version: APP_VERSION,
    timestamp: new Date().toISOString(),
    uptimeSeconds: process.uptime(),
    network: options.stellarNetwork ?? 'unknown',
    services: {
      stellarRpc,
      discord,
      database,
      eventRegistry: eventRegistryHealth,
    },
  };
}

function isRateLimitExempt(pathname: string): boolean {
  return pathname === '/health' || pathname === '/api/rate-limit/metrics';
}

export function createEventsServer(options: EventsServerOptions): http.Server {
  const corsOrigin = options.corsOrigin ?? 'http://localhost:5173';
  validateCsrfSecret(options.csrfSecret ?? process.env.CSRF_SECRET);
  const historyService = new NotificationHistoryService();
  const suggestionService = new SearchSuggestionService();
  const notificationSearchService = new NotificationSearchService();
  const rateLimiter = options.rateLimit ? new RateLimiter(options.rateLimit) : undefined;
  // Replay protection (#853): remembers every signature we accepted inside the
  // freshness window so a captured request cannot be resubmitted. Kept
  // independent of the optional client-supplied `Idempotency-Key` header,
  // which an attacker replaying a request would simply omit.
  const webhookReplayCache = new WebhookReplayCache({
    maxEntries: options.webhookReplayCacheMaxEntries ?? 10_000,
  });
  const webhookAuditService = new SecurityAuditService(getDatabase());
  // Idempotency-Key handling for event-management mutations (#1114). Callers
  // that wire a database pass a SQLite-backed service; otherwise retries are
  // still deduplicated within this process.
  const apiIdempotency =
    options.apiIdempotencyService ?? new ApiIdempotencyService(new InMemoryApiIdempotencyStore());
  const writeStoredResponse = (
    res: http.ServerResponse,
    response: StoredApiResponse,
    headers: Record<string, string>,
  ): void => {
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    sendJson(res, response.statusCode, response.body);
  };
  const destinationService =
    options.destinationService !== undefined
      ? options.destinationService
      : new DestinationService({ db: getDatabase(), auditService: webhookAuditService });
  // Response-time tracking (#491)
  const responseTime =
    options.responseTimeMiddleware !== undefined && options.responseTimeMiddleware !== null
      ? options.responseTimeMiddleware
      : new ResponseTimeMiddleware({ slowRequestThresholdMs: options.slowRequestThresholdMs });

  const server = http.createServer(async (req, res) => {
    addSecurityHeaders(res, {
      isProduction: options.isProduction ?? process.env.NODE_ENV === 'production',
    });

    // Request-ID middleware (#686): assigns (or validates+reuses) a requestId
    // and resolves a correlationId for every request, stamping both onto the
    // response headers. See listener/src/middleware/request-id.ts.
    const { requestId, correlationId } = applyRequestIdMiddleware(req, res);
    const startTime = Date.now();

    // Start response-time tracking for this request (#491)
    responseTime.start(res);

    // Request size and media-type policy (#1138).
    // Request framing (#1208): reject ambiguous Content-Length /
    // Transfer-Encoding combinations before any body is read so proxies and
    // this server always agree on request boundaries.
    const framing = validateRequestFraming(req, res);
    if (!framing.allowed) {
      logger.warn('Rejected ambiguous HTTP request framing', {
        requestId,
        correlationId,
        method: req.method,
        url: sanitizeUrl(req.url ?? '/'),
        reason: framing.reason,
      });
      return;
    }

    // Request body size limit.
    //
    // Resolved before the body is read so bulk endpoints get their larger
    // ceiling while ordinary endpoints keep the configured default. Screening
    // here means an oversized payload is answered and the socket destroyed
    // before a route handler starts accumulating it in memory.
    const requestUrl = new URL(req.url ?? '/', 'http://localhost');
    const requestPolicy = resolveRequestPolicy(
      req.method ?? 'GET',
      requestUrl.pathname,
      options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
    );
    const maxBodyBytes = requestPolicy.maxBytes;

    const bodyLimit = await enforceBodyLimit(req, res, {
      maxBytes: maxBodyBytes,
      onRejected: (reason, observedBytes) => {
        logger.warn('Request body exceeded size limit', {
          requestId,
          correlationId,
          method: req.method,
          url: sanitizeUrl(req.url ?? '/'),
          reason,
          observedBytes,
          maxBytes: maxBodyBytes,
        });
      },
    });
    if (!bodyLimit.allowed) {
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', corsOrigin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-API-Key, X-CSRF-Token, Authorization, X-Correlation-Id, X-Request-Id, Last-Event-ID',
    );
    if (corsOrigin !== '*') {
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
    res.setHeader(
      'Access-Control-Expose-Headers',
      'X-Request-Id, X-Correlation-Id, X-Response-Time',
    );

    const url = requestUrl;
    const pathname = url.pathname;

    // ── API Route Versioning (#386, #984) ──────────────────────────────────
    // Normalise /api/vN/* → /api/* using the central version registry so that
    // every route handler operates on the canonical path form.  The registry
    // also applies X-API-Version, Deprecation, Sunset, and Link headers
    // automatically based on the ROUTE_CATALOG lifecycle status.
    {
      const { normalisedPath } = normaliseApiPath(url.pathname);
      url.pathname = normalisedPath;
    }
    if (
      handleCsrfProtection(req, res, {
        pathname: url.pathname,
        allowedOrigin: corsOrigin,
        isProduction: options.isProduction ?? process.env.NODE_ENV === 'production',
        secret: options.csrfSecret ?? process.env.CSRF_SECRET,
      })
    ) {
      return;
    }
    applyVersionHeaders(req.method ?? 'GET', url.pathname, res);

    // Standardize response Content-Type for all API responses (#647)
    if (req.method !== 'OPTIONS') {
      res.setHeader('Content-Type', 'application/json');
    }
    /**
     * Enforces X-API-Key auth for protected endpoints. Sends a 401 and returns
     * false when the request is not authenticated.
     */
    const requireApiKey = (): boolean => {
      const auth = authenticateApiKey(req, options.apiKeys);
      if (auth.authenticated) return true;
      logger.warn('API key authentication failed', {
        requestId,
        correlationId,
        method: req.method,
        path: url.pathname,
        reason: auth.reason,
      });
      res.setHeader('WWW-Authenticate', 'ApiKey header="X-API-Key"');
      sendErr(res, 401, API_KEY_AUTH_MESSAGES[auth.reason], ErrorCode.UNAUTHORIZED);
      return false;
    };

    // The rate-limit metrics endpoint is an observability route and must stay
    // reachable even after a client exhausts its quota — otherwise callers
    // can't read the very metrics that explain why they are being throttled.
    const isRateLimitExempt =
      req.method === 'GET' && (pathname === '/api/rate-limit/metrics' || pathname === '/health');

    if (rateLimiter && !isRateLimitExempt) {
      const allowed = await rateLimiter.handle(req, res as any);
      if (!allowed) return;
    }

    if (req.method === 'OPTIONS') {
      res.removeHeader('Content-Type');
      res.writeHead(204);
      res.end();
      return;
    }

    // Reject unsupported media types before any route reads the body (#1138).
    // validateContentType intentionally leaves safe methods, empty bodies and
    // requests without a Content-Type header alone for backward compatibility.
    // Route-level checks remain in place as a second line of defence.
    if (!validateContentType(req, res, requestPolicy.allowedContentTypes)) {
      return;
    }

    // Template API routes (handled first for priority)
    // Note: route matching is handled inline below for NotificationTemplateService compatibility.
    // url.pathname is already rewritten from /api/v1/* → /api/* above
    if (options.schedulerTemplateService && url.pathname.startsWith('/api/templates')) {
      const auth = await authorizeRequest(req, {
        apiKeys: options.apiKeys,
        credentialService: options.credentialService,
      });
      if (!auth.allowed) {
        if (auth.status === 401) res.setHeader('WWW-Authenticate', 'ApiKey header="X-API-Key"');
        sendErr(res, auth.status, auth.message, auth.code, auth.details);
        return;
      }
      (req as http.IncomingMessage & { authPrincipal?: AuthPrincipal }).authPrincipal =
        auth.principal;
      handleTemplateRoutes(req, res, requestId, options.schedulerTemplateService)
        .then((handled) => {
          if (!handled) {
            sendErr(res, 404, 'Not found', ErrorCode.NOT_FOUND);
          }
        })
        .catch((error) => {
          logger.error('Template route handler error', { error, requestId, correlationId });
          handleApiError(res, error, requestId, correlationId);
        });
      return;
    }

    if (
      await handleCredentialRoutes(req, res, url, {
        credentialService: options.credentialService,
        apiKeys: options.apiKeys,
      })
    ) {
      return;
    }

    if (
      await handleDestinationRoutes(req, res, url, {
        destinationService,
        credentialService: options.credentialService,
        apiKeys: options.apiKeys,
        requireAuthentication: options.requireDestinationAuth,
      })
    ) {
      return;
    }

    // GET /health
    if (req.method === 'GET' && url.pathname === '/health') {
      buildHealthResponse(options)
        .then((health) => {
          const httpStatus = health.status === 'error' ? 503 : 200;
          sendJson(res, httpStatus, health);
        })
        .catch((err) => {
          logger.error('Health check failed unexpectedly', {
            error: err,
            requestId,
            correlationId,
          });
          handleOperationalError(res, err, {
            requestId,
            correlationId,
            fallbackMessage: 'Internal health check failure',
          });
        });
      return;
    }

    // GET /api/status
    if (req.method === 'GET' && url.pathname === '/api/status') {
      buildStatusResponse(options)
        .then((status) => {
          sendOk(res, 200, status);
        })
        .catch((err) => {
          logger.error('Status check failed unexpectedly', {
            error: err,
            requestId,
            correlationId,
          });
          handleOperationalError(res, err, {
            requestId,
            correlationId,
            fallbackMessage: 'Internal status check failure',
          });
        });
      return;
    }

    // GET /api/internal/diagnostics/event-latency — per-stage processing
    // latency (issue #1120). Internal: requires an API key when keys are
    // configured; responses carry identifiers and durations only.
    if (req.method === 'GET' && url.pathname === EVENT_LATENCY_DIAGNOSTICS_PATH) {
      if (!requireApiKey()) return;
      getEventLatencyDiagnostics(url, eventLatencyStore, options.eventTimingsReader)
        .then((result) => writeDiagnostics(res, result))
        .catch((error) => {
          logger.error('Event latency diagnostics failed', { error, requestId, correlationId });
          sendErr(res, 500, 'Diagnostics unavailable', ErrorCode.INTERNAL_ERROR);
        });
      return;
    }

    // GET /api/events/history?fromLedger=<n>&toLedger=<n>
    //
    // Returns events from the in-process registry whose ledger number falls
    // within the requested inclusive range.  Both query parameters are
    // required; the range must be well-formed and must not exceed
    // MAX_LEDGER_RANGE (10 000) ledgers.
    if (req.method === 'GET' && url.pathname === '/api/events/history') {
      const fromParam = url.searchParams.get('fromLedger');
      const toParam = url.searchParams.get('toLedger');

      let range: { startLedger: number; endLedger: number };
      try {
        range = parseLedgerRangeParams(fromParam, toParam);
      } catch (err) {
        if (err instanceof ValidationError) {
          sendErr(res, 400, 'Invalid ledger range', ErrorCode.BAD_REQUEST, validationErrorBody(err));
        } else {
          sendErr(res, 400, 'Invalid ledger range', ErrorCode.BAD_REQUEST);
        }
        return;
      }

      const events = eventRegistry.getEventsByLedgerRange(range.startLedger, range.endLedger);

      logger.info('Handling GET /api/events/history', {
        requestId,
        correlationId,
        startLedger: range.startLedger,
        endLedger: range.endLedger,
        returned: events.length,
      });

      sendOk(res, 200, {
        count: events.length,
        startLedger: range.startLedger,
        endLedger: range.endLedger,
        events,
      });

      logger.info('GET /api/events/history complete', {
        requestId,
        correlationId,
        startLedger: range.startLedger,
        endLedger: range.endLedger,
        returned: events.length,
        durationMs: Date.now() - startTime,
      });
      return;
    }

    // GET /api/version — version catalog and deprecation registry (#984)
    if (req.method === 'GET' && url.pathname === '/api/version') {
      sendOk(res, 200, buildVersionCatalog());
      return;
    }

    // GET /api/events
    if (req.method === 'GET' && url.pathname.startsWith('/api/events')) {
      const limitParam = url.searchParams.get('limit');
      const parsedLimit = limitParam ? parseInt(limitParam, 10) : undefined;
      const paginationParams = normalizePaginationParams(
        parsedLimit !== undefined && !Number.isNaN(parsedLimit) ? parsedLimit : undefined
      );
      const events = eventRegistry.getEvents(paginationParams.limit);

      logger.info('Handling GET /api/events', { requestId, correlationId, limit: paginationParams.limit });

      sendOk(res, 200, { count: eventRegistry.count(), events });

      logger.info('GET /api/events complete', {
        requestId,
        correlationId,
        returned: events.length,
        durationMs: Date.now() - startTime,
      });
      return;
    }

    // GET /api/indexing/health
    if (req.method === 'GET' && url.pathname === '/api/indexing/health') {
      const networkTip = await fetchNetworkTipLedger(options.stellarRpcUrl);
      const ingestion = eventRegistry.getIngestionSnapshot();

      const now = Date.now();
      const processingDelayMs =
        ingestion.lastIngestedAt === null ? null : Math.max(0, now - ingestion.lastIngestedAt);

      const indexedLedger = ingestion.lastIngestedLedger;
      const networkTipLedger = networkTip.ledger;
      const ledgerLag =
        indexedLedger === null || networkTipLedger === null
          ? null
          : Math.max(0, networkTipLedger - indexedLedger);

      const derived = deriveIndexingStatus({ indexedLedger, networkTipLedger, processingDelayMs });

      const response: IndexingHealthResponse = {
        status: derived.status,
        timestamp: new Date().toISOString(),
        indexedLedger,
        networkTipLedger,
        ledgerLag,
        processingDelayMs,
        lastIngestedAt: ingestion.lastIngestedAt
          ? new Date(ingestion.lastIngestedAt).toISOString()
          : null,
        detail: derived.detail ?? networkTip.errorDetail,
      };

      sendOk(res, 200, response);
      return;
    }

    // GET /api/analytics
    if (req.method === 'GET' && url.pathname === '/api/analytics') {
      const aggregator =
        options.analyticsAggregator !== undefined
          ? options.analyticsAggregator
          : getNotificationAnalyticsAggregator();

      if (!aggregator) {
        sendErr(res, 503, 'Analytics aggregator unavailable', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      const snapshot = aggregator.snapshot();
      const reset = url.searchParams.get('reset') === 'true';

      logger.info('Handling GET /api/analytics', {
        requestId,
        correlationId,
        totalRecorded: snapshot.totalRecorded,
        reset,
        durationMs: Date.now() - startTime,
      });

      sendOk(res, 200, snapshot);

      if (reset) {
        aggregator.reset();
        logger.info('Analytics snapshot reset after read', { requestId, correlationId });
      }
      return;
    }

    // GET /api/analytics/history
    if (req.method === 'GET' && url.pathname === '/api/analytics/history') {
      if (!options.metricsStore) {
        sendErr(res, 503, 'Metrics store unavailable', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }
      const limitParam = url.searchParams.get('limit');
      const sinceParam = url.searchParams.get('since');
      const limit = limitParam ? parseInt(limitParam, 10) : undefined;
      const since = sinceParam ? new Date(sinceParam) : undefined;
      options.metricsStore
        .getHistory(limit, since)
        .then((snapshots) => {
          sendOk(res, 200, { snapshots });
        })
        .catch((error) => {
          logger.error('Failed to fetch metrics history', { error, requestId, correlationId });
          handleOperationalError(res, error, { requestId, correlationId });
        });
      return;
    }

    // GET /api/notifications/health
    if (req.method === 'GET' && url.pathname === '/api/notifications/health') {
      const report = options.healthMonitor?.getLastReport() ?? null;
      if (!report) {
        sendJson(res, 503, { error: 'Health monitor not configured or no report yet' });
        return;
      }
      const httpStatus = report.status === 'unhealthy' ? 503 : 200;
      sendJson(res, httpStatus, report);
      return;
    }

    // GET /api/rate-limit/metrics
    if (req.method === 'GET' && url.pathname === '/api/rate-limit/metrics') {
      if (!rateLimiter) {
        sendJson(res, 200, {
          totalRequests: 0,
          blockedRequests: 0,
          allowedRequests: 0,
          uniqueClients: 0,
          topBlockedClients: [],
          startTime: new Date().toISOString(),
        });
        return;
      }
      sendJson(res, 200, rateLimiter.getMetrics());
      return;
    }

    // POST /api/webhooks
    if (req.method === 'POST' && url.pathname === '/api/webhooks') {
      if (!validateContentType(req, res, ['application/json'])) {
        return;
      }

      const idempotencyKey = IdempotencyKeyService.extractKey(req.headers) ?? undefined;

      const writeAuthFailure = (statusCode: number, message: string, code: string): void => {
        res.writeHead(statusCode, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: { code, message }, code }));
      };

      collectRawBody(req)
        .then(async (rawBody) => {
          const sourceIp =
            (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
            (req.socket?.remoteAddress as string | undefined);

          const secrets = options.webhookSecrets ?? [];
          const maxAgeSeconds = options.signatureExpirationSeconds ?? 300;

          const auth = await verifyWebhookRequest({
            headers: req.headers as Record<string, string | string[] | undefined>,
            rawBody,
            secrets,
            sourceIp,
            requestId,
            correlationId,
            maxAgeSeconds,
            requireTimestamp: options.requireWebhookTimestamp !== false,
            replayCache: webhookReplayCache,
            auditService: webhookAuditService,
          });

          if (!auth.authenticated) {
            logger.warn('Webhook authentication failed', {
              requestId,
              correlationId,
              code: auth.errorCode,
            });
            writeAuthFailure(auth.statusCode, auth.message, auth.errorCode);
            return;
          }

          try {
            const acceptWebhook = async (): Promise<{ status: string; verified: boolean }> => {
              logger.info('Webhook received and signature verified', {
                requestId,
                correlationId,
                keyId: auth.keyId,
                timestampVerified: auth.timestampVerified,
                sourceIp,
                contentLength: rawBody.length,
                idempotencyKey,
              });
              return { status: 'accepted', verified: true };
            };

            if (idempotencyKey) {
              // Webhooks create no notification row, so they use the generic
              // idempotency store (#1114) rather than idempotency_keys, whose
              // FK to scheduled_notifications they cannot satisfy. Response
              // shapes are unchanged: 202 first, 200 + replay:true on retry,
              // flat { error, code } bodies for rejections.
              const outcome = await apiIdempotency.execute(
                {
                  key: idempotencyKey,
                  scope: `webhook:${auth.keyId ?? 'unknown'}`,
                  method: 'POST',
                  path: url.pathname,
                  body: rawBody,
                },
                async () => ({ statusCode: 202, body: await acceptWebhook() }),
              );
              if (outcome.response.statusCode === 202) {
                res.writeHead(outcome.replayed ? 200 : 202, {
                  'Content-Type': 'application/json',
                  'X-Idempotent-Replay': outcome.replayed ? 'true' : 'false',
                });
                res.end(
                  JSON.stringify({
                    ...(outcome.response.body as object),
                    replay: outcome.replayed,
                  }),
                );
              } else {
                const rejection = (outcome.response.body as {
                  error?: { code?: string; message?: string };
                }).error;
                if (rejection?.code === 'IDEMPOTENCY_KEY_MISMATCH') {
                  logger.warn('Webhook rejected: idempotency key reused with different body', {
                    requestId,
                    correlationId,
                    idempotencyKey,
                  });
                }
                for (const [name, value] of Object.entries(outcome.headers)) {
                  res.setHeader(name, value);
                }
                writeAuthFailure(
                  outcome.response.statusCode,
                  rejection?.message ?? 'Idempotency check failed',
                  rejection?.code ?? 'IDEMPOTENCY_ERROR',
                );
              }
            } else {
              const result = await acceptWebhook();
              res.writeHead(202, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify(result));
            }
          } catch (err) {
            if (err instanceof IdempotencyKeyReuseError) {
              logger.warn('Webhook rejected: idempotency key reused with different body', {
                requestId,
                correlationId,
                idempotencyKey,
              });
              writeAuthFailure(err.statusCode, err.message, err.code);
              return;
            }
            logger.error('Failed to process webhook', { requestId, correlationId, error: err });
            handleOperationalError(res, err, {
              requestId,
              correlationId,
              fallbackMessage: 'Internal server error',
            });
          }
        })
        .catch((err) => {
          logger.error('Failed to read webhook body', {
            requestId,
            correlationId,
            error: err instanceof Error ? err.message : String(err),
          });
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({ error: 'Failed to read request body', code: 'BODY_READ_FAILED' }),
          );
        });
      return;
    }

    // POST /api/notifications/validate-batch
    if (req.method === 'POST' && url.pathname === '/api/notifications/validate-batch') {
      if (!validateContentType(req, res, ['application/json'])) {
        return;
      }

      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString();
      });
      req.on('end', () => {
        try {
          const data = JSON.parse(body || 'null');
          const batch = Array.isArray(data) ? data : data?.notifications;
          const validator = new BatchValidationService();
          const result = validator.validate(batch);

          if (!result.valid) {
            sendOk(res, 400, result);
            logger.warn('Batch validation rejected', {
              requestId,
              correlationId,
              errorCount: result.errors.length,
            });
            return;
          }

          sendOk(res, 200, result);
          logger.info('Batch validation passed', {
            requestId,
            correlationId,
            processedCount: result.processedCount,
          });
        } catch (error) {
          logger.error('Failed to validate notification batch', {
            error,
            requestId,
            correlationId,
          });
          sendOk(res, 400, {
            valid: false,
            processedCount: 0,
            errors: [
              { index: -1, code: 'PARSE_ERROR', message: 'Request body must be valid JSON.' },
            ],
          });
        }
      });
      return;
    }

    // POST /api/notifications/import — bulk import from JSON or CSV
    if (req.method === 'POST' && url.pathname === '/api/notifications/import') {
      // Authenticate before revealing anything about service availability.
      if (!requireApiKey()) return;

      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      if (!validateContentType(req, res, ['application/json', 'text/csv', 'application/csv'])) {
        return;
      }

      const apiKeyHeader = req.headers['x-api-key'];
      if (options.apiKeys && options.apiKeys.length > 0) {
        const provided = Array.isArray(apiKeyHeader) ? apiKeyHeader[0] : apiKeyHeader;
        const allowed = options.apiKeys.some((k) => k.key === provided);
        if (!allowed) {
          sendErr(res, 401, 'Unauthorized', ErrorCode.UNAUTHORIZED);
          return;
        }
      }

      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString();
      });
      req.on('end', async () => {
        try {
          const contentType = req.headers['content-type'] || '';
          const importer = new NotificationImportService(options.notificationAPI!);
          const summary = await importer.importFromBody(body, contentType, { requestId });
          sendOk(res, 200, summary);
          logger.info('Bulk notification import finished', {
            requestId,
            correlationId,
            imported: summary.imported,
            skipped: summary.skipped,
          });
        } catch (error) {
          logger.error('Failed to import notifications', { error, requestId, correlationId });
          handleApiError(res, error, requestId, correlationId);
        }
      });
      return;
    }

    // GET /api/admin/audit — Administrative Audit History Viewer (#1225)
    //
    // Returns recorded administrative activity (security audit log entries)
    // in reverse-chronological order. Supports filtering by action type and
    // date range, plus limit/offset pagination. Sensitive values are masked
    // before serialization and only authorized administrators may read it.
    if (req.method === 'GET' && url.pathname === '/api/admin/audit') {
      const auth = await authorizeRequest(req, {
        apiKeys: options.apiKeys,
        credentialService: options.credentialService,
      });
      if (!auth.allowed) {
        if (auth.status === 401) res.setHeader('WWW-Authenticate', 'ApiKey header="X-API-Key"');
        sendErr(res, auth.status, auth.message, auth.code, auth.details);
        return;
      }

      const principal = auth.principal as
        | (AuthPrincipal & { role?: string; roles?: string[] })
        | undefined;
      const roles = [
        ...(Array.isArray(principal?.roles) ? principal!.roles! : []),
        ...(typeof principal?.role === 'string' ? [principal.role] : []),
      ].map((r) => r.toLowerCase());
      const isAdmin = roles.includes('admin') || roles.includes('administrator');

      if (!isAdmin) {
        logger.warn('Rejected non-admin access to audit history', {
          requestId,
          correlationId,
          actor: principal?.name ?? principal?.id ?? 'unknown',
        });
        sendErr(res, 403, 'Forbidden: administrator role required', ErrorCode.FORBIDDEN);
        return;
      }

      const action = url.searchParams.get('action') ?? undefined;
      const fromParam = url.searchParams.get('from') ?? url.searchParams.get('startDate');
      const toParam = url.searchParams.get('to') ?? url.searchParams.get('endDate');

      const parseDate = (value: string | null | undefined): Date | undefined => {
        if (!value) return undefined;
        const parsed = new Date(value);
        return Number.isNaN(parsed.getTime()) ? undefined : parsed;
      };

      const from = parseDate(fromParam);
      const to = parseDate(toParam);
      if ((fromParam && !from) || (toParam && !to)) {
        sendErr(res, 400, 'Invalid date filter', ErrorCode.BAD_REQUEST);
        return;
      }

      const limitParam = url.searchParams.get('limit');
      const offsetParam = url.searchParams.get('offset');
      const limit = limitParam
        ? Math.min(Math.max(parseInt(limitParam, 10) || 50, 1), 200)
        : 50;
      const offset = offsetParam ? Math.max(parseInt(offsetParam, 10) || 0, 0) : 0;

      try {
        const db = getDatabase();
        const clauses: string[] = [];
        const params: unknown[] = [];

        if (action) {
          clauses.push('action = ?');
          params.push(action);
        }
        if (from) {
          clauses.push('timestamp >= ?');
          params.push(from.toISOString());
        }
        if (to) {
          clauses.push('timestamp <= ?');
          params.push(to.toISOString());
        }

        const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

        const countRow = await db.get<{ total: number }>(
          `SELECT COUNT(*) AS total FROM security_audit_log ${where}`,
          params,
        );
        const total = Number(countRow?.total ?? 0);

        const rows = await db.all<Record<string, unknown>>(
          `SELECT * FROM security_audit_log ${where} ORDER BY timestamp DESC LIMIT ? OFFSET ?`,
          [...params, limit, offset],
        );

        const records = rows.map((row) => {
          const redacted = redactSensitiveFields(row) as Record<string, unknown>;
          const ts = redacted.timestamp;
          return {
            ...redacted,
            timestamp:
              ts instanceof Date ? ts.toISOString() : typeof ts === 'string' ? ts : null,
          };
        });

        logger.info('Handling GET /api/admin/audit', {
          requestId,
          correlationId,
          action,
          from: from?.toISOString(),
          to: to?.toISOString(),
          limit,
          offset,
          returned: records.length,
          total,
        });

        sendOk(res, 200, { total, limit, offset, records });
      } catch (error) {
        logger.error('Failed to load administrative audit history', {
          error,
          requestId,
          correlationId,
        });
        sendErr(res, 500, 'Failed to load audit history', ErrorCode.INTERNAL_ERROR);
      }
      return;
    }

    // GET & POST /api/admin/export (and /api/export) — Data Export Utility (#850)
    if (
      (req.method === 'GET' || req.method === 'POST') &&
      (url.pathname === '/api/admin/export' || url.pathname === '/api/export')
    ) {
      // Administrative endpoint: authorization is enforced server-side via the
      // shared auth module regardless of frontend restrictions, and is never
      // left open when no API keys/credentials happen to be configured —
      // this route can return sensitive data (`includeSensitive`), so it must
      // fail closed (#1135).
      const exportSourceIp =
        (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
        (req.socket?.remoteAddress as string | undefined);
      const exportAuth = await authorizeRequest(req, {
        apiKeys: options.apiKeys,
        credentialService: options.credentialService,
        requireAuthentication: true,
      });
      await webhookAuditService
        .record({
          action: 'admin_action',
          actor: exportAuth.allowed
            ? (principalClientId(exportAuth.principal) ?? 'anonymous')
            : 'anonymous',
          sourceIp: exportSourceIp,
          requestId,
          correlationId,
          outcome: exportAuth.allowed ? 'http_200' : `http_${exportAuth.status}`,
          details: { route: url.pathname, method: req.method },
        })
        .catch((err) => {
          logger.error('Failed to write security audit record', { err, requestId, correlationId });
        });
      if (!exportAuth.allowed) {
        if (exportAuth.status === 401) res.setHeader('WWW-Authenticate', 'ApiKey header="X-API-Key"');
        sendErr(res, exportAuth.status, exportAuth.message, exportAuth.code, exportAuth.details);
        return;
      }

      const processExport = async (rawFilters: Record<string, unknown>) => {
        try {
          const exportService =
            options.dataExportService ?? new DataExportService(getDatabase());

          const validation = validatePayload(rawFilters, Schemas.dataExport);
          if (!validation.valid) {
            sendErr(
              res,
              400,
              `Validation failed: ${validation.issues[0]?.message}`,
              ErrorCode.BAD_REQUEST,
              validation.issues
            );
            return;
          }

          const type = (rawFilters.type as 'notifications' | 'events' | 'all') || 'all';
          const format = (rawFilters.format as 'json' | 'csv') || 'json';
          const includeSensitive =
            rawFilters.includeSensitive === true || rawFilters.includeSensitive === 'true';

          const limit = rawFilters.limit ? Number(rawFilters.limit) : undefined;
          const offset = rawFilters.offset ? Number(rawFilters.offset) : undefined;

          const result = await exportService.exportData({
            type,
            format,
            includeSensitive,
            notificationFilters: {
              status: rawFilters.status as string | undefined,
              notificationType: (rawFilters.channel || rawFilters.notificationType) as string | undefined,
              targetRecipient: (rawFilters.recipient || rawFilters.targetRecipient) as string | undefined,
              contractAddress: (rawFilters.contract || rawFilters.contractAddress) as string | undefined,
              fromDate: (rawFilters.from || rawFilters.fromDate) as string | undefined,
              toDate: (rawFilters.to || rawFilters.toDate) as string | undefined,
              limit,
              offset,
            },
            eventFilters: {
              status: rawFilters.status as string | undefined,
              eventType: rawFilters.eventType as string | undefined,
              contractAddress: (rawFilters.contract || rawFilters.contractAddress) as string | undefined,
              fromDate: (rawFilters.from || rawFilters.fromDate) as string | undefined,
              toDate: (rawFilters.to || rawFilters.toDate) as string | undefined,
              limit,
              offset,
            },
          });

          if (format === 'csv') {
            res.writeHead(200, {
              'Content-Type': 'text/csv',
              'Content-Disposition': 'attachment; filename="notifychain-export.csv"',
            });
            res.end(result.csvContent || '');
            return;
          }

          sendOk(res, 200, result);
        } catch (error) {
          logger.error('Failed to export data', { error, requestId, correlationId });
          handleApiError(res, error, requestId, correlationId);
        }
      };

      if (req.method === 'GET') {
        const queryParams: Record<string, unknown> = {};
        url.searchParams.forEach((val, key) => {
          queryParams[key] = val;
        });
        await processExport(queryParams);
        return;
      } else {
        let body = '';
        req.on('data', (chunk) => { body += chunk.toString(); });
        req.on('end', async () => {
          try {
            const bodyParams = body ? JSON.parse(body) : {};
            await processExport(bodyParams);
          } catch (jsonErr) {
            sendErr(res, 400, 'Malformed JSON payload in request body', ErrorCode.PARSE_ERROR);
          }
        });
        return;
      }
    }

    // POST /api/schedule
    if (req.method === 'POST' && url.pathname === '/api/schedule') {
      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      if (!validateContentType(req, res, ['application/json'])) {
        return;
      }

      const idempotencyKey = IdempotencyKeyService.extractKey(req.headers) ?? undefined;
      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString();
      });
      req.on('end', async () => {
        let data: any;
        try {
          data = JSON.parse(body);
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: 'Request body must be valid JSON.',
              code: ErrorCode.PARSE_ERROR,
            }),
          );
          return;
        }

        try {
          const hasLocalSchedule = data.timeZone != null || data.localDateTime != null;
          const hasDestinationRef = typeof data.destinationId === 'string' && data.destinationId.trim().length > 0;
          if ((!data.executeAt && !hasLocalSchedule) || !data.payload || (!data.targetRecipient && !hasDestinationRef)) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                error: 'Missing required fields: executeAt (or timeZone + localDateTime), payload, targetRecipient (or destinationId)',
                code: 'MISSING_FIELDS',
              }),
            );
            return;
          }


          if (data.contractAddress != null && !isValidStellarContractId(data.contractAddress)) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                error: 'contractAddress must be a valid Stellar contract identifier (56-character Base32 string starting with C)',
                code: 'INVALID_CONTRACT_ADDRESS',
              }),
            );
            return;
          }

          let scheduleOwnerId: string | undefined;
          let resolvedTargetRecipient: string = data.targetRecipient;
          let resolvedNotificationType: NotificationType | undefined = data.notificationType;
          let validatedDestinationId: string | undefined;

          if (data.destinationId != null) {
            if (typeof data.destinationId !== 'string' || !data.destinationId.trim()) {
              sendErr(res, 400, 'destinationId must be a non-empty string', ErrorCode.BAD_REQUEST);
              return;
            }

            const destAuth = await authorizeRequest(req, {
              apiKeys: options.apiKeys,
              credentialService: options.credentialService,
              requiredScopes: ['webhooks:manage'],
              requireAuthentication: options.requireDestinationAuth,
            });

            if (!destAuth.allowed) {
              if (destAuth.status === 401) {
                res.setHeader('WWW-Authenticate', 'ApiKey header="X-API-Key"');
              }
              sendErr(res, destAuth.status, destAuth.message, destAuth.code, destAuth.details);
              return;
            }

            const resolvedOwner = resolveDestinationOwnerId(destAuth.principal, req);

            if (!resolvedOwner) {
              sendErr(res, 401, 'Unable to resolve destination owner', ErrorCode.UNAUTHORIZED);
              return;
            }

            if (!destinationService) {
              sendErr(res, 503, 'Destination service is not configured', ErrorCode.SERVICE_UNAVAILABLE);
              return;
            }

            const ownedDestination = await destinationService.resolveOwnedDestination(
              data.destinationId.trim(),
              resolvedOwner,
            );

            scheduleOwnerId = ownedDestination.ownerId;
            validatedDestinationId = ownedDestination.id;
            resolvedTargetRecipient = ownedDestination.targetRecipient;

            if (!resolvedNotificationType) {
              resolvedNotificationType =
                ownedDestination.provider === 'discord'
                  ? NotificationType.DISCORD
                  : ownedDestination.provider === 'email'
                    ? NotificationType.EMAIL
                    : NotificationType.WEBHOOK;
            }
          }
          }

          }

          let executeAt: Date;
          let timezone: string = data.timeZone ?? 'UTC';
          let metadata = data.metadata;
          // Normalized timezone reported back in the response (#1162). Local
          // schedules echo the IANA zone the client supplied; a plain
          // `executeAt` is already an absolute instant, stored and reported
          // in UTC.
          let timezone = 'UTC';
          if (data.timeZone != null || data.localDateTime != null) {
            if (typeof data.timeZone !== 'string' || typeof data.localDateTime !== 'string') {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  error: 'timeZone and localDateTime are both required for a local schedule',
                  code: 'INVALID_LOCAL_SCHEDULE',
                }),
              );
              return;
            }
            if (
              data.recurrence != null &&
              data.recurrence !== 'daily' &&
              data.recurrence !== 'weekly'
            ) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  error: 'recurrence must be daily or weekly',
                  code: 'INVALID_LOCAL_SCHEDULE',
                }),
              );
              return;
            }
            try {
              const resolved = resolveLocalDateTime(data.localDateTime, data.timeZone);
              executeAt = resolved.executeAt;
              timezone = resolved.timeZone;
              const base =
                metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {};
              metadata = {
                ...base,
                localSchedule: {
                  timeZone: data.timeZone,
                  localDateTime: resolved.requestedLocal,
                  recurrence: data.recurrence,
                  kind: resolved.kind,
                  resolvedLocal: resolved.resolvedLocal,
                },
              };
            } catch (scheduleError) {
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({
                  error: (scheduleError as Error).message,
                  code: 'INVALID_LOCAL_SCHEDULE',
                }),
              );
              return;
            }
          } else {
            // #1162: executeAt may be an absolute (Z/offset) instant or a
            // naive local time paired with an optional `timezone` field;
            // either way the resolved instant is stored and reported in UTC.
            try {
              const resolved = parseExecuteAtWithTimezone(data.executeAt, data.timezone);
              executeAt = resolved.utcDate;
              timezone = resolved.timezone;
            } catch (error) {
              if (error instanceof InvalidTimezoneError) throw error;
              res.writeHead(400, { 'Content-Type': 'application/json' });
              res.end(
                JSON.stringify({ error: 'executeAt is not a valid date', code: 'INVALID_DATE' }),
              );
              return;
            }
          }

          const schedule = async (): Promise<{
            id: number;
            executeAt: string;
            timezone: string;
            executeAtLocal: string;
          }> => {
            const notificationId = await options.notificationAPI!.scheduleNotification({
              payload: data.payload,
              notificationType: resolvedNotificationType || NotificationType.DISCORD,
              targetRecipient: resolvedTargetRecipient,
              executeAt,
              timezone,
              expiresAt: data.expiresAt,
              maxRetries: data.maxRetries,
              priority: data.priority,
              eventId: data.eventId,
              contractAddress: data.contractAddress,
              metadata: data.metadata,
              recurrence: data.recurrence,
              ...(validatedDestinationId ? { destinationId: validatedDestinationId } : {}),
              ...(scheduleOwnerId ? { ownerId: scheduleOwnerId } : {}),
            });
            logger.info('Notification scheduled via API', {
              requestId,
              correlationId,
              notificationId,
              executeAt: executeAt.toISOString(),
              timezone,
            });
            return {
              id: notificationId,
              executeAt: executeAt.toISOString(),
              timezone,
              executeAtLocal: formatInTimezone(executeAt, timezone),
            };
          };

          if (options.idempotencyService && idempotencyKey) {
            const outcome = await options.idempotencyService.processWithIdempotency(
              idempotencyKey,
              data,
              schedule,
              { requestId, correlationId },
            );
            const statusCode = outcome.isDuplicate ? 200 : 201;
            const result = outcome.result as {
              id: number;
              executeAt: string;
              timezone: string;
              executeAtLocal: string;
            };
            res.writeHead(statusCode, {
              'Content-Type': 'application/json',
              'X-Idempotent-Replay': outcome.isDuplicate ? 'true' : 'false',
            });
            res.end(
              JSON.stringify({
                id: result.id,
                executeAt: result.executeAt,
                timezone: result.timezone,
                executeAtLocal: result.executeAtLocal,
                replay: outcome.isDuplicate,
              }),
            );
            return;
          }

          const scheduled = await schedule();
          res.writeHead(201, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(scheduled));
        } catch (error) {
          if (error instanceof DestinationOwnershipError) {
            sendErr(res, 403, error.message, ErrorCode.FORBIDDEN);
            return;
          }
          if (error instanceof DestinationNotFoundError) {
            sendErr(res, 404, error.message, ErrorCode.NOT_FOUND);
            return;
          }
          if (error instanceof DestinationValidationError) {
            sendErr(res, 422, error.message, ErrorCode.UNPROCESSABLE);
            return;
          }
          if (error instanceof ScheduleValidationError) {
            const response = toScheduleValidationResponse(error);
            res.writeHead(response.statusCode, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(response.body));
            return;
          }
          if (error instanceof InvalidTimezoneError) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: error.message, code: 'INVALID_TIMEZONE' }));
            return;
          }
          if (error instanceof IdempotencyKeyReuseError) {
            logger.warn('Schedule API rejected request: idempotency key body mismatch', {
              requestId,
              correlationId,
              idempotencyKey,
            });
            res.writeHead(error.statusCode, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: error.message, code: error.code }));
            return;
          }

          const anyError = error as any;
          if (anyError?.name === 'PayloadTooLargeError') {
            logger.warn('Payload too large', {
              error,
              requestId,
              correlationId,
              payloadSizeBytes: anyError.payloadSizeBytes,
              maxSizeBytes: anyError.maxSizeBytes,
            });
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: anyError.message, code: 'PAYLOAD_TOO_LARGE' }));
            return;
          }

          logger.error('Failed to schedule notification', {
            error: error instanceof Error ? error.message : String(error),
            requestId,
            correlationId,
          });
          if (handleQueryTimeout(res, error, requestId, correlationId)) return;
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: (error as Error).message, code: 'SCHEDULE_FAILED' }));
        }
      });
      return;
    }

    // GET /api/schedule/stats
    if (req.method === 'GET' && url.pathname === '/api/schedule/stats') {
      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      options.notificationAPI
        .getStatistics()
        .then((stats) => {
          sendOk(res, 200, stats);
        })
        .catch((error) => {
          logger.error('Failed to get scheduler stats', { error, requestId, correlationId });
          handleOperationalError(res, error, { requestId, correlationId });
        });
      return;
    }

    // GET /api/schedule/execution-metrics
    if (req.method === 'GET' && url.pathname === '/api/schedule/execution-metrics') {
      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }
      (options.notificationAPI as any)
        .getExecutionMetrics()
        .then((metrics: unknown) => {
          sendOk(res, 200, metrics);
        })
        .catch((error: Error) => {
          logger.error('Failed to get execution metrics', { error, requestId, correlationId });
          handleOperationalError(res, error, { requestId, correlationId });
        });
      return;
    }

    // GET /api/schedule/retry-distribution
    if (req.method === 'GET' && url.pathname === '/api/schedule/retry-distribution') {
      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }
      (options.notificationAPI as any)
        .getRetryDistribution()
        .then((distribution: unknown) => {
          sendOk(res, 200, distribution);
        })
        .catch((error: Error) => {
          logger.error('Failed to get retry distribution', { error, requestId, correlationId });
          handleOperationalError(res, error, { requestId, correlationId });
        });
      return;
    }

    // GET /api/schedule/jobs — background job monitoring snapshot
    if (req.method === 'GET' && url.pathname === '/api/schedule/jobs') {
      const monitor = getJobMonitor();
      const limitParam = url.searchParams.get('limit');
      const limit = limitParam ? Math.min(Math.max(parseInt(limitParam, 10) || 25, 1), 200) : 25;
      sendOk(res, 200, {
        ...monitor.getSnapshot(),
        recentJobs: monitor.listRecentJobs(limit),
        recentFailures: monitor.listFailures(limit),
      });
      return;
    }

    // GET /api/schedule/jobs/failures — failed job log
    if (req.method === 'GET' && url.pathname === '/api/schedule/jobs/failures') {
      const monitor = getJobMonitor();
      const limitParam = url.searchParams.get('limit');
      const limit = limitParam ? Math.min(Math.max(parseInt(limitParam, 10) || 50, 1), 200) : 50;
      sendOk(res, 200, {
        failures: monitor.listFailures(limit),
        count: monitor.listFailures(limit).length,
      });
      return;
    }

    // GET /api/schedule/retry-statistics
    if (req.method === 'GET' && url.pathname === '/api/schedule/retry-statistics') {
      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      options.notificationAPI
        .getRetryStatistics()
        .then((stats) => {
          sendOk(res, 200, stats);
        })
        .catch((error) => {
          logger.error('Failed to get retry statistics', { error, requestId, correlationId });
          handleApiError(res, error, requestId, correlationId);
        });
      return;
    }

    // GET /api/schedule/queue — queue visibility: list pending jobs
    // Returns jobs currently waiting in the queue with id, type, enqueued
    // time (createdAt), scheduled delivery time (executeAt), priority, and
    // retryCount.  Accepts an optional ?limit= query param (default 100).
    if (req.method === 'GET' && url.pathname === '/api/schedule/queue') {
      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      const limitParam = url.searchParams.get('limit');
      const limit = limitParam
        ? Math.max(1, Math.min(500, parseInt(limitParam, 10) || 100))
        : undefined;

      options.notificationAPI
        .getPendingJobs(limit)
        .then((jobs) => {
          logger.info('Handling GET /api/schedule/queue', {
            requestId,
            correlationId,
            count: jobs.length,
            durationMs: Date.now() - startTime,
          });
          sendOk(res, 200, { count: jobs.length, jobs });
        })
        .catch((error) => {
          logger.error('Failed to get pending jobs', { error, requestId, correlationId });
          handleApiError(res, error, requestId, correlationId);
        });
      return;
    }

    // GET /api/schedule/queue/metrics — operational metrics for notification queue activity (#797)
    if (
      req.method === 'GET' &&
      (url.pathname === '/api/schedule/queue/metrics' ||
        url.pathname === '/api/schedule/queue-metrics' ||
        url.pathname === '/api/notifications/queue-metrics')
    ) {
      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      options.notificationAPI
        .getQueueOperationalMetrics()
        .then((metrics) => {
          logger.info('Handling GET /api/schedule/queue/metrics', {
            requestId,
            correlationId,
            durationMs: Date.now() - startTime,
          });
          sendOk(res, 200, metrics);
        })
        .catch((error) => {
          logger.error('Failed to get queue operational metrics', {
            error,
            requestId,
            correlationId,
          });
          handleApiError(res, error, requestId, correlationId);
        });
      return;
    }

    // PATCH /api/schedule/:id — modify an eligible pending schedule.
    const patchScheduleMatch = url.pathname.match(/^\/api\/schedule\/(\d+)$/);
    if (req.method === 'PATCH' && patchScheduleMatch) {
      if (!requireApiKey()) return;
      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }
      const id = Number(patchScheduleMatch[1]);
      const versionHeader = req.headers['if-match'] ?? req.headers['x-schedule-version'];
      const rawVersion = Array.isArray(versionHeader) ? versionHeader[0] : versionHeader;
      const expectedVersion = Number(
        String(rawVersion ?? '').replace(/^W\//, '').replace(/^"/, '').replace(/"$/, ''),
      );
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
        sendErr(
          res,
          428,
          'Provide the current schedule version in If-Match or X-Schedule-Version.',
          ErrorCode.BAD_REQUEST,
        );
        return;
      }
      if (!validateContentType(req, res, ['application/json'])) return;
      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString();
      });
      req.on('end', () => {
        void (async () => {
          try {
            const patch = JSON.parse(body || '{}');
            const allowed = new Set([
              'payload', 'notificationType', 'targetRecipient', 'executeAt', 'expiresAt',
              'maxRetries', 'priority', 'eventId', 'contractAddress', 'metadata',
            ]);
            if (
              !patch ||
              typeof patch !== 'object' ||
              Array.isArray(patch) ||
              Object.keys(patch).some((key) => !allowed.has(key)) ||
              Object.keys(patch).length === 0
            ) {
              sendErr(
                res,
                400,
                'Provide a non-empty JSON object containing only modifiable schedule fields.',
                ErrorCode.BAD_REQUEST,
              );
              return;
            }
            if (patch.executeAt !== undefined) patch.executeAt = new Date(patch.executeAt);
            const updated = await options.notificationAPI!.modifyNotification(
              id,
              expectedVersion,
              patch,
              requestId,
            );
            if (!updated) {
              sendErr(res, 404, 'Notification not found', ErrorCode.NOT_FOUND);
              return;
            }
            res.setHeader('ETag', `"${updated.version ?? expectedVersion + 1}"`);
            sendOk(res, 200, updated);
          } catch (error) {
            const statusCode = Number((error as any)?.statusCode);
            if (error instanceof SyntaxError) {
              sendErr(res, 400, 'Invalid JSON', ErrorCode.PARSE_ERROR);
              return;
            }
            if (Number.isInteger(statusCode) && statusCode >= 400 && statusCode < 500) {
              const errorCode = statusCode === 409 ? ErrorCode.CONFLICT : ErrorCode.BAD_REQUEST;
              sendErr(res, statusCode, (error as Error).message, errorCode);
              return;
            }
            if (error instanceof Error && !/SQLITE_|database|constraint/i.test(error.message)) {
              sendErr(res, 422, error.message, ErrorCode.BAD_REQUEST);
              return;
            }
            logger.error('Failed to modify scheduled notification', { id, error, requestId, correlationId });
            handleApiError(res, error, requestId, correlationId);
          }
        })();
      });
      return;
    }

    // POST /api/schedule/:id/recovery — resolve an operator intervention hold.
    const recoveryMatch = url.pathname.match(/^\/api\/schedule\/(\d+)\/recovery$/);
    if (req.method === 'POST' && recoveryMatch) {
      if (!requireApiKey()) return;
      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }
      let body = '';
      req.on('data', (chunk) => {
        body += chunk.toString();
      });
      req.on('end', () => {
        void (async () => {
          try {
            const data = JSON.parse(body || '{}');
            if (data.action !== 'EXECUTE' && data.action !== 'EXPIRE') {
              sendErr(res, 400, 'action must be EXECUTE or EXPIRE', ErrorCode.BAD_REQUEST);
              return;
            }
            const result = await options.notificationAPI!.resolveRecovery(
              Number(recoveryMatch[1]),
              data.action,
            );
            if (!result) {
              sendErr(res, 409, 'Schedule is not awaiting intervention or does not exist', ErrorCode.CONFLICT);
              return;
            }
            sendOk(res, 200, result);
          } catch (error) {
            if (error instanceof SyntaxError) {
              sendErr(res, 400, 'Invalid JSON', ErrorCode.PARSE_ERROR);
              return;
            }
            handleApiError(res, error, requestId, correlationId);
          }
        })();
      });
      return;
    }

    // POST /api/schedule/:id/resume — release a notification held by the
    // intervene missed-schedule policy so the next poll delivers it.
    const resumeMatch = url.pathname.match(/^\/api\/schedule\/(\d+)\/resume$/);
    if (req.method === 'POST' && resumeMatch) {
      if (!requireApiKey()) return;
      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      const id = parseInt(resumeMatch[1], 10);
      options.notificationAPI
        .releaseMissedSchedule(id)
        .then((released) => {
          if (!released) {
            sendErr(
              res,
              404,
              'Notification not found or not awaiting intervention',
              ErrorCode.NOT_FOUND,
            );
            return;
          }
          sendOk(res, 200, { id, released: true });
        })
        .catch((error) => {
          logger.error('Failed to release missed schedule', { error, requestId, correlationId, id });
          sendErr(res, 500, (error as Error).message, ErrorCode.INTERNAL_ERROR);
        });
      return;
    }

    // GET /api/schedule/:id/audit — audit trail for a scheduled notification.
    const scheduleAuditMatch = url.pathname.match(/^\/api\/schedule\/(\d+)\/audit$/);
    if (req.method === 'GET' && scheduleAuditMatch) {
      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      const id = parseInt(scheduleAuditMatch[1], 10);
      options.notificationAPI
        .getScheduleAuditHistory(id)
        .then((records) => {
          sendOk(res, 200, {
            scheduledNotificationId: id,
            records: records.map((r) => ({
              id: r.id,
              action: r.action,
              actor: r.actor,
              timestamp: r.timestamp.toISOString(),
              fromStatus: r.fromStatus,
              toStatus: r.toStatus,
              details: r.details,
            })),
          });
        })
        .catch((error) => {
          logger.error('Failed to get schedule audit history', {
            error,
            requestId,
            correlationId,
            id,
          });
          handleOperationalError(res, error, { requestId, correlationId });
        });
      return;
    }

    // GET /api/schedule/:id
    if (req.method === 'GET' && url.pathname.startsWith('/api/schedule/')) {
      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      const id = parseInt(url.pathname.split('/').pop() || '', 10);
      if (isNaN(id)) {
        sendErr(res, 400, 'Invalid notification ID', ErrorCode.BAD_REQUEST);
        return;
      }

      options.notificationAPI
        .getNotification(id)
        .then((notification) => {
          if (!notification) {
            sendErr(res, 404, 'Notification not found', ErrorCode.NOT_FOUND);
            return;
          }
          sendOk(res, 200, notification);
        })
        .catch((error) => {
          logger.error('Failed to get notification', { error, requestId, correlationId, id });
          handleOperationalError(res, error, { requestId, correlationId });
        });
      return;
    }

    // POST /api/schedule/:id/cancel — primary schedule cancellation endpoint (#969)
    // Also supports legacy POST /api/notifications/:id/cancel
    const scheduleCancelMatch = url.pathname.match(
      /^\/api\/(?:schedule|notifications)\/(\d+)\/cancel$/,
    );
    if (req.method === 'POST' && scheduleCancelMatch) {
      if (!options.notificationAPI) {
        sendErr(res, 503, 'Scheduler not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      const id = parseInt(scheduleCancelMatch[1], 10);
      if (isNaN(id)) {
        sendErr(res, 400, 'Invalid notification ID', ErrorCode.BAD_REQUEST);
        return;
      }

      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        void (async () => {
          // Parse before the idempotent section: malformed input changes no
          // state, so it is rejected without consuming the key.
          let parsed: { reason?: string };
          try {
            parsed = body ? (JSON.parse(body) as { reason?: string }) : {};
          } catch {
            sendErr(res, 400, 'Invalid JSON', ErrorCode.PARSE_ERROR);
            return;
          }

          // Responses are built as values so the idempotency layer (#1114)
          // can store and replay them exactly. Clients without an
          // Idempotency-Key header get the same responses as before.
          const cancel = async (): Promise<StoredApiResponse> => {
            const result = await options.notificationAPI!.cancelSchedule(
              id,
              parsed.reason,
              requestId,
            );

            if (result.state === 'not_found') {
              return { statusCode: 404, body: errEnvelope(result.message, ErrorCode.NOT_FOUND) };
            }

            if (result.state === 'already_final') {
              // Completed / failed / processing — do not silently undo.
              return {
                statusCode: 409,
                body: {
                  cancelled: false,
                  state: result.state,
                  status: result.status,
                  message: result.message,
                  notification: result.notification ?? null,
                },
              };
            }

            // Fresh cancel and idempotent already_cancelled both return 200.
            return {
              statusCode: 200,
              body: ok({
                cancelled: result.cancelled,
                state: result.state,
                status: result.status,
                message: result.message,
                notification: result.notification ?? null,
              }),
            };
          };

          try {
            const outcome = await apiIdempotency.execute(
              {
                key: IdempotencyKeyService.extractKey(req.headers),
                scope: idempotencyScopeFor(req.headers['x-api-key']),
                method: 'POST',
                path: url.pathname,
                body: parsed,
              },
              cancel,
            );
            writeStoredResponse(res, outcome.response, outcome.headers);
          } catch (error) {
            logger.error('Failed to cancel notification', { error, requestId, correlationId, id });
            handleOperationalError(res, error, { requestId, correlationId });
          }
        })();
      });
      return;
    }

    function isValidApiKey(
      apiKey: string | undefined,
      allowedKeys: Array<{ key: string; name?: string }> | undefined,
    ): boolean {
      if (!allowedKeys || allowedKeys.length === 0) {
        // If no API keys are configured, allow unauthenticated access is allowed (for backward compatibility)
        return true;
      }
      if (!apiKey) {
        return false;
      }
      return allowedKeys.some((k) => k.key === apiKey);
    }

    // Get delivery receipts for a scheduled notification
    const receiptPath = url.pathname.match(/^\/api\/notifications\/(\d+)\/receipts$/);
    if (req.method === 'GET' && receiptPath) {
      const apiKey = req.headers['x-api-key'] as string | undefined;
      if (!isValidApiKey(apiKey, options.apiKeys)) {
        sendErr(res, 401, 'Unauthorized: Invalid or missing API key', ErrorCode.UNAUTHORIZED);
        return;
      }

      if (!options.deliveryReceiptRepository) {
        sendErr(res, 503, 'Delivery receipt storage is not configured', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      const rawStatus = url.searchParams.get('status');
      const statuses: DeliveryReceiptStatus[] = ['delivered', 'failed', 'rejected', 'pending'];
      if (rawStatus && !statuses.includes(rawStatus as DeliveryReceiptStatus)) {
        sendErr(res, 400, 'Invalid delivery receipt status', ErrorCode.BAD_REQUEST);
        return;
      }

      options.deliveryReceiptRepository
        .findByNotificationId(Number(receiptPath[1]), rawStatus as DeliveryReceiptStatus | undefined)
        .then((receipts) => sendOk(res, 200, { receipts }))
        .catch((error) => {
          logger.error('Failed to retrieve delivery receipts', { error, requestId, correlationId });
          handleOperationalError(res, error, {
            requestId,
            correlationId,
            fallbackMessage: 'Failed to retrieve delivery receipts',
          });
        });
      return;
    }

    // Get notification delivery history endpoint.
    // Matched on the rewritten pathname so /api/v1/notifications/history is
    // routed (and authenticated) the same as the unversioned path.
    if (req.method === 'GET' && url.pathname === '/api/notifications/history') {
      if (!requireApiKey()) return;
      const limit = url.searchParams.get('limit') ? parseInt(url.searchParams.get('limit')!, 10) : undefined;
      const offset = url.searchParams.get('offset') ? parseInt(url.searchParams.get('offset')!, 10) : undefined;
      const cursor = url.searchParams.get('cursor') || undefined;
      const status = url.searchParams.get('status') as 'SUCCESS' | 'FAILED' | 'RETRY' | null;
      const startDate = url.searchParams.get('startDate');
      const endDate = url.searchParams.get('endDate');

      logger.info('Handling GET /api/notifications/history', {
        requestId,
        correlationId,
        limit,
        offset,
        cursor,
        status,
        startDate,
        endDate,
      });

      historyService
        .getHistory({
          limit,
          offset,
          cursor,
          status: status || undefined,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
        })
        .then((result) => {
          sendJson(res, 200, result);
          logger.info('GET /api/notifications/history complete', {
            requestId,
            correlationId,
            total: result.total,
            durationMs: Date.now() - startTime,
          });
        })
        .catch((error) => {
          logger.error('Failed to retrieve notification history', {
            error,
            requestId,
            correlationId,
          });
          handleOperationalError(res, error, { requestId, correlationId });
        });
      return;
    }

    // GET /api/notifications/search
    if (req.method === 'GET' && url.pathname === '/api/notifications/search') {
      const q = url.searchParams.get('q') ?? undefined;
      const sender = url.searchParams.get('sender') ?? undefined;
      const txHash = url.searchParams.get('txHash') ?? undefined;
      const eventId = url.searchParams.get('eventId') ?? undefined;
      const status = url.searchParams.get('status') ?? undefined;
      const type = url.searchParams.get('type') ?? undefined;
      const startDate = url.searchParams.get('startDate') ?? undefined;
      const endDate = url.searchParams.get('endDate') ?? undefined;
      const limit = url.searchParams.get('limit')
        ? parseInt(url.searchParams.get('limit')!, 10)
        : undefined;
      const offset = url.searchParams.get('offset')
        ? parseInt(url.searchParams.get('offset')!, 10)
        : undefined;
      const rawSortBy = url.searchParams.get('sortBy') ?? undefined;
      const sortBy = rawSortBy === 'oldest' || rawSortBy === 'status' ? rawSortBy : 'newest';

      logger.info('Handling GET /api/notifications/search', {
        requestId,
        correlationId,
        q,
        sender,
        txHash,
        eventId,
        status,
        type,
        startDate,
        endDate,
        limit,
        offset,
        sortBy,
      });

      notificationSearchService
        .search({
          q,
          sender,
          txHash,
          eventId,
          status,
          type,
          startDate,
          endDate,
          limit,
          offset,
          sortBy,
        })
        .then((result) => {
          sendOk(res, 200, result);
          logger.info('GET /api/notifications/search complete', {
            requestId,
            total: result.total,
            durationMs: Date.now() - startTime,
          });
        })
        .catch((error) => {
          logger.error('Failed to search notifications', { error, requestId, correlationId });
          handleOperationalError(res, error, { requestId, correlationId });
        });
      return;
    }

    // GET /api/search/suggestions
    if (req.method === 'GET' && url.pathname === '/api/search/suggestions') {
      const q = url.searchParams.get('q') || '';
      const limit = url.searchParams.get('limit')
        ? parseInt(url.searchParams.get('limit')!, 10)
        : undefined;

      logger.info('Handling GET /api/search/suggestions', { requestId, correlationId, q, limit });

      suggestionService
        .getSuggestions(q, limit)
        .then((result) => {
          sendOk(res, 200, result);
          logger.info('GET /api/search/suggestions complete', {
            requestId,
            correlationId,
            durationMs: Date.now() - startTime,
          });
        })
        .catch((error) => {
          logger.error('Failed to retrieve search suggestions', {
            error,
            requestId,
            correlationId,
          });
          handleOperationalError(res, error, { requestId, correlationId });
        });
      return;
    }

    // GET /api/templates
    if (req.method === 'GET' && url.pathname === '/api/templates') {
      if (!options.templateService) {
        sendErr(res, 503, 'Template service not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      logger.info('Handling GET /api/templates', { requestId, correlationId });
      (options.templateService as any)
        .listAll()
        .then((templates: any[]) => {
          sendOk(res, 200, templates.map(serializeTemplate));
        })
        .catch((error: Error) => {
          logger.error('Failed to list templates', { error, requestId, correlationId });
          handleOperationalError(res, error, { requestId, correlationId });
        });
      return;
    }

    // GET /api/templates/:id/audit
    const templateAuditMatch = url.pathname.match(/^\/api\/templates\/([^/]+)\/audit$/);
    if (req.method === 'GET' && templateAuditMatch) {
      if (!options.templateService) {
        sendErr(res, 503, 'Template service not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      const templateId = decodeURIComponent(templateAuditMatch[1]);
      logger.info('Handling GET /api/templates/:id/audit', {
        requestId,
        correlationId,
        templateId,
      });

      (options.templateService as any)
        .getAuditHistory(templateId)
        .then(async (records: any[]) => {
          const template = await (options.templateService as any).getById(templateId);
          if (!template && records.length === 0) {
            sendErr(res, 404, 'Template not found', ErrorCode.NOT_FOUND);
            return;
          }
          sendOk(res, 200, { templateId, records: records.map(serializeAuditRecord) });
        })
        .catch((error: Error) => {
          logger.error('Failed to load template audit history', {
            error,
            requestId,
            correlationId,
            templateId,
          });
          handleOperationalError(res, error, { requestId, correlationId });
        });
      return;
    }

    // GET /api/templates/:id
    const getTemplateMatch = url.pathname.match(/^\/api\/templates\/([^/]+)$/);
    if (req.method === 'GET' && getTemplateMatch) {
      if (!options.templateService) {
        sendErr(res, 503, 'Template service not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      const templateId = decodeURIComponent(getTemplateMatch[1]);
      logger.info('Handling GET /api/templates/:id', { requestId, correlationId, templateId });

      (options.templateService as any)
        .getById(templateId)
        .then((template: any) => {
          if (!template) {
            sendErr(res, 404, 'Template not found', ErrorCode.NOT_FOUND);
            return;
          }
          sendOk(res, 200, serializeTemplate(template));
        })
        .catch((error: Error) => {
          logger.error('Failed to load template', { error, requestId, correlationId, templateId });
          handleOperationalError(res, error, { requestId, correlationId });
        });
      return;
    }

    // PUT /api/templates/:id
    if (req.method === 'PUT' && getTemplateMatch) {
      if (!options.templateService) {
        sendErr(res, 503, 'Template service not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      if (!validateContentType(req, res, ['application/json'])) {
        return;
      }

      const templateId = decodeURIComponent(getTemplateMatch[1]);
      const actor = resolveRequestActor(req);
      logger.info('Handling PUT /api/templates/:id', {
        requestId,
        correlationId,
        templateId,
        actor,
      });

      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        void (async () => {
          try {
            const parsed = JSON.parse(body) as unknown;
            const input = parseTemplateUpdateBody(parsed);
            const updated = await (options.templateService as any).update(templateId, input, actor);
            logger.info('PUT /api/templates/:id complete', {
              requestId,
              correlationId,
              templateId,
              actor,
              durationMs: Date.now() - startTime,
            });
            sendOk(res, 200, serializeTemplate(updated));
          } catch (error) {
            if (error instanceof SyntaxError) {
              sendErr(res, 400, 'Invalid JSON', ErrorCode.PARSE_ERROR);
              return;
            }
            if (error instanceof TemplateNotFoundError) {
              sendErr(res, 404, error.message, ErrorCode.NOT_FOUND);
              return;
            }
            if (
              error instanceof TemplateValidationError ||
              (error instanceof Error && error.message.startsWith('Invalid body'))
            ) {
              sendErr(res, 400, (error as Error).message, ErrorCode.BAD_REQUEST);
              return;
            }
            logger.error('Failed to update template', {
              error,
              requestId,
              correlationId,
              templateId,
              actor,
            });
            handleOperationalError(res, error, { requestId, correlationId });
          }
        })();
      });
      return;
    }

    // DELETE /api/templates/:id
    const deleteTemplateMatch = url.pathname.match(/^\/api\/templates\/([^/]+)$/);
    if (req.method === 'DELETE' && deleteTemplateMatch) {
      if (!options.templateService) {
        sendErr(res, 503, 'Template service not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      const templateId = decodeURIComponent(deleteTemplateMatch[1]);
      logger.info('Handling DELETE /api/templates/:id', { requestId, correlationId, templateId });

      (options.templateService as any)
        .delete(templateId)
        .then(() => {
          sendOk(res, 200, { deleted: true });
        })
        .catch((error: any) => {
          if (error instanceof TemplateNotFoundError) {
            sendErr(res, 404, error.message, ErrorCode.NOT_FOUND);
            return;
          }
          logger.error('Failed to delete template', {
            error,
            requestId,
            correlationId,
            templateId,
          });
          handleOperationalError(res, error, { requestId, correlationId });
        });
      return;
    }

    // POST /api/templates
    if (req.method === 'POST' && url.pathname === '/api/templates') {
      if (!options.templateService) {
        sendErr(res, 503, 'Template service not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      if (!validateContentType(req, res, ['application/json'])) {
        return;
      }

      logger.info('Handling POST /api/templates', { requestId, correlationId });
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        void (async () => {
          try {
            const parsed = JSON.parse(body) as CreateNotificationTemplateInput;
            if (!parsed?.id || !parsed?.name || !parsed?.type || !parsed?.body) {
              sendErr(
                res,
                400,
                'Invalid body: id, name, type, and body are required',
                ErrorCode.BAD_REQUEST,
              );
              return;
            }

            const created = await (options.templateService as any).create(parsed);
            sendOk(res, 201, serializeTemplate(created));
          } catch (error) {
            if (error instanceof SyntaxError) {
              sendErr(res, 400, 'Invalid JSON', ErrorCode.PARSE_ERROR);
              return;
            }
            if (error instanceof TemplateValidationError) {
              sendErr(res, 400, error.message, ErrorCode.BAD_REQUEST);
              return;
            }
            logger.error('Failed to create template', { error, requestId, correlationId });
            handleOperationalError(res, error, { requestId, correlationId });
          }
        })();
      });
      return;
    }

    // POST /api/templates/:id/render
    const templateRenderMatch = url.pathname.match(/^\/api\/templates\/([^/]+)\/render$/);
    if (req.method === 'POST' && templateRenderMatch) {
      if (!options.templateService) {
        sendErr(res, 503, 'Template service not enabled', ErrorCode.SERVICE_UNAVAILABLE);
        return;
      }

      if (!validateContentType(req, res, ['application/json'])) {
        return;
      }

      const templateId = decodeURIComponent(templateRenderMatch[1]);
      logger.info('Handling POST /api/templates/:id/render', {
        requestId,
        correlationId,
        templateId,
      });

      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        void (async () => {
          try {
            const parsed = body ? (JSON.parse(body) as Record<string, string>) : {};
            const template = await (options.templateService as any).getById(templateId);
            if (!template) {
              sendErr(res, 404, `Template not found: ${templateId}`, ErrorCode.NOT_FOUND);
              return;
            }
            const rendered = (options.templateService as any).renderTemplate(template, parsed);
            sendOk(res, 200, rendered);
          } catch (error) {
            if (error instanceof SyntaxError) {
              sendErr(res, 400, 'Invalid JSON', ErrorCode.PARSE_ERROR);
              return;
            }
            if (error instanceof TemplateRenderError) {
              sendErr(res, 422, error.message, ErrorCode.UNPROCESSABLE);
              return;
            }
            logger.error('Failed to render template', {
              error,
              requestId,
              correlationId,
              templateId,
            });
            handleOperationalError(res, error, { requestId, correlationId });
          }
        })();
      });
      return;
    }

    // GET /api/preferences/:userId
    const getPrefsMatch = url.pathname.match(/^\/api\/preferences\/([^/]+)$/);
    if (req.method === 'GET' && getPrefsMatch) {
      const userId = decodeURIComponent(getPrefsMatch[1]);
      logger.info('Handling GET /api/preferences/:userId', { requestId, correlationId, userId });
      const prefs = preferenceStore.get(userId);
      sendOk(res, 200, prefs);
      return;
    }

    // PUT /api/preferences/:userId
    const putPrefsMatch = url.pathname.match(/^\/api\/preferences\/([^/]+)$/);
    if (req.method === 'PUT' && putPrefsMatch) {
      if (!validateContentType(req, res, ['application/json'])) {
        return;
      }

      const userId = decodeURIComponent(putPrefsMatch[1]);
      logger.info('Handling PUT /api/preferences/:userId', { requestId, correlationId, userId });
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        try {
          const input: PreferencesUpdateInput = JSON.parse(body);
          if (!input || typeof input.categories !== 'object') {
            logger.warn('PUT /api/preferences/:userId invalid body', {
              requestId,
              correlationId,
              userId,
            });
            sendErr(
              res,
              400,
              'Invalid body: expected { categories: { [key]: boolean } }',
              ErrorCode.BAD_REQUEST,
            );
            return;
          }
          const updated = preferenceStore.update(userId, input);
          logger.info('PUT /api/preferences/:userId complete', {
            requestId,
            correlationId,
            userId,
            durationMs: Date.now() - startTime,
          });
          sendOk(res, 200, updated);
        } catch {
          logger.error('PUT /api/preferences/:userId invalid JSON', {
            requestId,
            correlationId,
            userId,
          });
          sendErr(res, 400, 'Invalid JSON', ErrorCode.PARSE_ERROR);
        }
      });
      return;
    }

    // GET /api/archive, GET /api/archive/:id, POST /api/archive/run
    if (
      options.archiveStore &&
      (url.pathname === '/api/archive' || url.pathname.startsWith('/api/archive/'))
    ) {
      // POST /api/archive/run is an administrative action (triggers an
      // on-demand archive cycle) and must enforce authorization server-side,
      // independently of frontend restrictions and even when no API
      // keys/credentials happen to be configured (#1135).
      if (req.method === 'POST' && url.pathname === '/api/archive/run') {
        const archiveSourceIp =
          (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() ||
          (req.socket?.remoteAddress as string | undefined);
        const archiveAuth = await authorizeRequest(req, {
          apiKeys: options.apiKeys,
          credentialService: options.credentialService,
          requireAuthentication: true,
        });
        await webhookAuditService
          .record({
            action: 'admin_action',
            actor: archiveAuth.allowed
              ? (principalClientId(archiveAuth.principal) ?? 'anonymous')
              : 'anonymous',
            sourceIp: archiveSourceIp,
            requestId,
            correlationId,
            outcome: archiveAuth.allowed ? 'http_200' : `http_${archiveAuth.status}`,
            details: { route: url.pathname, method: req.method },
          })
          .catch((err) => {
            logger.error('Failed to write security audit record', { err, requestId, correlationId });
          });
        if (!archiveAuth.allowed) {
          if (archiveAuth.status === 401) res.setHeader('WWW-Authenticate', 'ApiKey header="X-API-Key"');
          sendErr(res, archiveAuth.status, archiveAuth.message, archiveAuth.code, archiveAuth.details);
          return;
        }
      }
      const handled = await handleArchiveRequest(
        req,
        res,
        {
          store: options.archiveStore,
          service: options.archiveService,
        },
        requestId,
      );
      if (handled) return;
    }

    // POST /api/admin/backfill + GET /api/admin/backfill/status (#1165)
    const backfillHandled = await handleBackfillRequest(req, res, url, {
      controller: options.ledgerRangeBackfill ?? null,
      apiKeys: options.apiKeys,
      requestId,
    });
    if (backfillHandled) return;

    // GET /api/notifications/delivery-metrics and /history  (Issue #482)
    const deliveryMetricsHandled = handleDeliveryMetricsRequest(
      req,
      res,
      url,
      {
        analyticsAggregator: options.analyticsAggregator,
        metricsStore: options.metricsStore,
      },
      { requestId, correlationId, startTime },
    );
    if (deliveryMetricsHandled) return;

    // GET /api/metrics/response-time — expose response-time counters (#491)
    if (req.method === 'GET' && url.pathname === '/api/metrics/response-time') {
      const metrics = responseTime.getMetrics();
      const reset = url.searchParams.get('reset') === 'true';
      sendOk(res, 200, metrics);
      if (reset) {
        responseTime.resetMetrics();
        logger.info('Response-time metrics reset', { requestId });
      }
      return;
    }

    logger.warn('Unhandled request', {
      requestId,
      correlationId,
      method: req.method,
      url: req.url,
    });
    sendErr(res, 404, 'Not found', ErrorCode.NOT_FOUND);
    responseTime.finish(req, res, requestId, 404);
  });

  if (rateLimiter) {
    const originalClose = server.close.bind(server);
    server.close = (callback?: (err?: Error) => void) => {
      rateLimiter.destroy();
      return originalClose(callback);
    };
  }

  return server;
}

export function startEventsServer(options: EventsServerOptions): http.Server {
  const server = createEventsServer(options);
  server.listen(options.port, () => {
    logger.info('Events API server listening', { port: options.port });
  });
  return server;
}
