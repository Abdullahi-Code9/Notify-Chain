/**
 * Webhook Notification Provider
 *
 * Delivers blockchain event notifications to a configured HTTP webhook
 * endpoint. Supports retry on server errors, batching for high-volume
 * notification streams, custom headers, timeout handling, and health checks.
 */

import type { NotificationProvider, ProviderConfig, ProviderSendResult } from './types';
import type { BlockchainEvent } from '../../types/event';

export interface WebhookProviderConfig extends ProviderConfig {
  enabled: boolean;
  /** Target webhook URL. Required — the provider throws without it. */
  webhookUrl: string;
  /** Request timeout in milliseconds. */
  timeout?: number;
  /** Maximum number of retry attempts for retryable failures. */
  maxRetries?: number;
  /** Maximum number of events delivered per batched request. */
  batchSize?: number;
  /** Extra HTTP headers merged into every outgoing request. */
  headers?: Record<string, string>;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BATCH_SIZE = 10;

/** HTTP status codes that must not be retried (client errors, etc.). */
function isNonRetryableStatus(status: number): boolean {
  return status >= 400 && status < 500;
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'AbortError' || /aborted|timed out|timeout/i.test(error.message))
  );
}

function buildHeaders(customHeaders: Record<string, string> | undefined): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    ...(customHeaders ?? {}),
  };
}

export class WebhookProvider implements NotificationProvider {
  private config: WebhookProviderConfig;

  constructor(config: Partial<WebhookProviderConfig> = {}) {
    if (!config.webhookUrl) {
      throw new Error('webhookUrl is required');
    }

    this.config = {
      enabled: true,
      webhookUrl: config.webhookUrl,
      timeout: config.timeout ?? DEFAULT_TIMEOUT_MS,
      maxRetries: config.maxRetries ?? DEFAULT_MAX_RETRIES,
      batchSize: config.batchSize ?? DEFAULT_BATCH_SIZE,
      headers: config.headers ?? {},
      ...config,
    };
  }

  getName(): string {
    return 'WebhookProvider';
  }

  isAvailable(): boolean {
    return this.config.enabled && Boolean(this.config.webhookUrl);
  }

  getConfig(): ProviderConfig {
    return { ...this.config };
  }

  updateConfig(config: Partial<ProviderConfig>): void {
    this.config = { ...this.config, ...config } as WebhookProviderConfig;
  }

  private async postJson(body: unknown): Promise<Response> {
    const controller = new AbortController();
    const timeoutMs = this.config.timeout ?? DEFAULT_TIMEOUT_MS;
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      return await fetch(this.config.webhookUrl, {
        method: 'POST',
        headers: buildHeaders(this.config.headers),
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async send(event: BlockchainEvent): Promise<ProviderSendResult> {
    if (!this.isAvailable()) {
      return {
        status: 'skipped',
        message: 'Webhook provider is disabled',
      };
    }

    const startTime = Date.now();
    let retryAttempts = 0;
    let lastError: { code: string; message: string } | null = null;

    for (;;) {
      try {
        const response = await this.postJson({
          type: 'blockchain_event',
          event,
        });

        if (response.ok) {
          return {
            status: 'success',
            message: 'Notification delivered to webhook',
            metadata: {
              durationMs: Date.now() - startTime,
              deliveryId: event.eventId,
              retryAttempts,
            },
          };
        }

        if (isNonRetryableStatus(response.status)) {
          return {
            status: 'failure',
            message: `Webhook rejected notification with status ${response.status}`,
            error: {
              code: `HTTP_${response.status}`,
              message: `Webhook endpoint responded with ${response.status}`,
            },
          };
        }

        lastError = {
          code: `HTTP_${response.status}`,
          message: `Webhook endpoint responded with ${response.status}`,
        };
      } catch (error) {
        if (isAbortError(error)) {
          return {
            status: 'failure',
            message: 'Webhook request timed out',
            error: {
              code: 'WEBHOOK_TIMEOUT',
              message: error instanceof Error ? error.message : String(error),
            },
          };
        }

        lastError = {
          code: 'NETWORK_ERROR',
          message: error instanceof Error ? error.message : String(error),
        };
      }

      if (retryAttempts >= (this.config.maxRetries ?? DEFAULT_MAX_RETRIES)) {
        break;
      }

      retryAttempts += 1;
    }

    return {
      status: 'failure',
      message: 'Webhook delivery failed after retries',
      error: {
        code: lastError?.code ?? 'WEBHOOK_FAILURE',
        message: lastError?.message ?? 'Unknown webhook failure',
      },
      metadata: {
        durationMs: Date.now() - startTime,
        retryAttempts,
      },
    };
  }

  async sendBatch(events: BlockchainEvent[]): Promise<ProviderSendResult[]> {
    if (events.length === 0) {
      return [];
    }

    const batchSize = this.config.batchSize ?? DEFAULT_BATCH_SIZE;
    const results: ProviderSendResult[] = [];
    const startTime = Date.now();

    for (let index = 0; index < events.length; index += batchSize) {
      const chunk = events.slice(index, index + batchSize);

      // The provider is disabled: report every event as skipped without any
      // network activity, mirroring the single-send behavior.
      if (!this.isAvailable()) {
        results.push(
          ...chunk.map(() => ({
            status: 'skipped' as const,
            message: 'Webhook provider is disabled',
          })),
        );
        continue;
      }

      try {
        const response = await this.postJson({
          type: 'blockchain_events_batch',
          count: chunk.length,
          events: chunk,
        });

        if (response.ok) {
          results.push(
            ...chunk.map((event) => ({
              status: 'success' as const,
              message: 'Batch notification delivered to webhook',
              metadata: {
                durationMs: Date.now() - startTime,
                deliveryId: event.eventId,
              },
            })),
          );
        } else {
          const failure = {
            status: 'failure' as const,
            message: `Webhook batch rejected with status ${response.status}`,
            error: {
              code: `HTTP_${response.status}`,
              message: `Webhook endpoint responded with ${response.status}`,
            },
          };
          results.push(...chunk.map(() => failure));
        }
      } catch (error) {
        const code = isAbortError(error) ? 'WEBHOOK_TIMEOUT' : 'NETWORK_ERROR';
        const failure = {
          status: 'failure' as const,
          message: 'Webhook batch delivery failed',
          error: {
            code,
            message: error instanceof Error ? error.message : String(error),
          },
        };
        results.push(...chunk.map(() => failure));
      }
    }

    return results;
  }

  async healthCheck(): Promise<{ healthy: boolean; reason?: string }> {
    if (!this.isAvailable()) {
      return {
        healthy: false,
        reason: 'Webhook health check failed: provider is disabled',
      };
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.timeout ?? DEFAULT_TIMEOUT_MS);

      try {
        const response = await fetch(this.config.webhookUrl, {
          method: 'HEAD',
          signal: controller.signal,
        });

        return {
          healthy: response.ok,
          reason: response.ok
            ? 'Webhook endpoint reachable'
            : `Webhook health check failed: endpoint responded with ${response.status}`,
        };
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      return {
        healthy: false,
        reason: `Webhook health check failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
      };
    }
  }

  async dispose(): Promise<void> {
    // Webhook delivery is stateless; nothing to release.
  }
}

export function createWebhookProvider(
  config: Partial<WebhookProviderConfig> = {},
): WebhookProvider {
  return new WebhookProvider(config);
}
