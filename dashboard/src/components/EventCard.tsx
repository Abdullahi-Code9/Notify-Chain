import { memo, type KeyboardEvent } from 'react';
import type { BlockchainEvent } from '../types/event';
import { formatRelativeTimestamp, formatTimestamp } from '../utils/formatTime';
import { formatPayloadPreview } from '../utils/payloadViewer';
import { getEventBadgeClass, isKnownEventType } from '../utils/eventTypeMapping';
import { formatRelativeTimestamp, formatTimestamp, formatUtcTimestamp } from '../utils/formatTime';
import { formatNumber } from '../utils/formatNumber';
import { useActiveTimeZone } from '../store/timezoneStore';
import { useActiveLocale } from '../store/localeStore';
import { CopyButton } from './CopyButton';

export type EventCardVariant = 'compact' | 'expanded';

export interface EventCardProps {
  event?: BlockchainEvent;
  variant?: EventCardVariant;
  isLoading?: boolean;
  onClick?: (event: BlockchainEvent) => void;
}

function shortenAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

import { getEventBadgeClass } from '../utils/eventTypeMapping';
import { EXTERNAL_LINK_PROPS, getEventExplorerUrl } from '../utils/explorerLinks';
import { PrintableEventDetails } from './PrintableEventDetails';

function SkeletonLine({ width = '100%', height = '14px' }: { width?: string; height?: string }) {
  return <span className="event-card__skeleton" style={{ width, height }} aria-hidden="true" />;
}

function LoadingCard({ variant }: { variant: EventCardVariant }) {
  return (
    <article className={`event-card event-card--${variant} event-card--loading`} aria-busy="true">
      {variant === 'compact' ? (
        <>
          <div className="event-card__primary">
            <SkeletonLine width="120px" height="16px" />
            <SkeletonLine width="80px" />
          </div>
          <div className="event-card__meta">
            <SkeletonLine width="150px" />
            <SkeletonLine width="90px" />
          </div>
          <div className="event-card__details">
            <SkeletonLine width="100px" />
            <SkeletonLine width="120px" />
          </div>
        </>
      ) : (
        <>
          <div className="event-card__header">
            <SkeletonLine width="160px" height="20px" />
            <SkeletonLine width="70px" height="22px" />
          </div>
          <div className="event-card__body">
            <div className="event-card__field">
              <SkeletonLine width="80px" />
              <SkeletonLine width="260px" />
            </div>
            <div className="event-card__field">
              <SkeletonLine width="80px" />
              <SkeletonLine width="200px" />
            </div>
            <div className="event-card__field">
              <SkeletonLine width="80px" />
              <SkeletonLine width="60px" />
            </div>
            <div className="event-card__field">
              <SkeletonLine width="80px" />
              <SkeletonLine width="140px" />
            </div>
            <div className="event-card__field">
              <SkeletonLine width="80px" />
              <SkeletonLine width="220px" />
            </div>
          </div>
        </>
      )}
    </article>
  );
}

function handleActivationKey(onClick: (e: BlockchainEvent) => void, event: BlockchainEvent) {
  return (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onClick(event);
    }
  };
}

function IdValue({ value, label }: { value: string; label: string }) {
  return (
    <dd className="event-card__id-value" title={value}>
      <span className="event-card__id-text">{shortenAddress(value)}</span>
      <CopyButton value={value} label={label} size="xs" />
    </dd>
  );
}

/** Always-string payload rendering so object-shaped values stay inspectable (#612). */
function payloadPreviewText(value: unknown): string {
  return formatPayloadPreview(value).preview;
}

function CompactCard({
  event,
  onClick,
}: {
  event: BlockchainEvent;
  onClick?: (e: BlockchainEvent) => void;
}) {
function CompactCard({ event, onClick }: { event: BlockchainEvent; onClick?: (e: BlockchainEvent) => void }) {
  const timeZone = useActiveTimeZone();
  const locale = useActiveLocale();
  const displayName = event.eventName ?? event.type;
  // Badge presentation keys off the event name; a null name intentionally
  // falls back to the neutral default badge (#504).
  const badgeClass = getEventBadgeClass(event.eventName ?? null);
  const isKnown = isKnownEventType(event.eventName ?? event.type);
  const Wrapper = onClick ? 'div' : 'article';

  return (
    <Wrapper
      className={`event-card event-card--compact${onClick ? ' event-card--clickable' : ''}`}
      data-event-id={event.eventId}
      data-event-type-known={isKnown ? 'true' : 'false'}
      onClick={onClick ? () => onClick(event) : undefined}
      role={onClick ? 'group' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-label={onClick ? `View details for ${displayName} event` : undefined}
      onKeyDown={onClick ? handleActivationKey(onClick, event) : undefined}
    >
      <div className="event-card__primary">
        <span className={`event-card__badge ${badgeClass}`}>{displayName}</span>
        <span className="event-card__ledger" data-raw={event.ledger}>
          Ledger {formatNumber(event.ledger, locale)}
        </span>
      </div>
      <div className="event-card__meta">
        <span className="event-card__address" title={event.contractAddress}>
          {shortenAddress(event.contractAddress)}
        </span>
        <span
          className="event-card__time"
          data-raw={event.receivedAt}
          title={`${formatTimestamp(event.receivedAt, timeZone, locale)} (UTC: ${formatUtcTimestamp(event.receivedAt)})`}
        >
          {formatRelativeTimestamp(event.receivedAt, Date.now(), timeZone, locale)}
        </span>
      </div>
      <div className="event-card__details">
        <span className="event-card__value-preview" title={payloadPreviewText(event.value)}>
          Value: {payloadPreviewText(event.value)}
        <span className="event-card__value-preview" data-raw={event.value} title={event.value}>
          Value: {formatNumber(event.value, locale)}
        </span>
        {event.txHash && (
          <span title={event.txHash}>
            Tx: {shortenAddress(event.txHash)}{' '}
            <CopyButton value={event.txHash} label="transaction hash" size="xs" />
          </span>
        )}
      </div>
    </Wrapper>
  );
}

function ExpandedCard({
  event,
  onClick,
}: {
  event: BlockchainEvent;
  onClick?: (e: BlockchainEvent) => void;
}) {
  const timeZone = useActiveTimeZone();
  const locale = useActiveLocale();
  const displayName = event.eventName ?? event.type;
  const badgeClass = getEventBadgeClass(event.eventName ?? null);
  const isKnown = isKnownEventType(event.eventName ?? event.type);
  const badgeClass = getEventBadgeClass(event.eventName);
  const explorerUrl = getEventExplorerUrl(event);
  const Wrapper = onClick ? 'div' : 'article';
  const topics = Array.isArray(event.topic) ? event.topic : [];

  return (
    <Wrapper
      className={`event-card event-card--expanded${onClick ? ' event-card--clickable' : ''}`}
      data-event-id={event.eventId}
      data-event-type-known={isKnown ? 'true' : 'false'}
      onClick={onClick ? () => onClick(event) : undefined}
      role={onClick ? 'group' : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-label={onClick ? `View details for ${displayName} event` : undefined}
      onKeyDown={onClick ? handleActivationKey(onClick, event) : undefined}
    >
      <div className="event-card__header">
        <h3 className="event-card__title">{displayName}</h3>
        <span className={`event-card__badge ${badgeClass}`}>{event.type}</span>
      </div>

      {!isKnown && (
        <p className="event-card__unknown-note">
          Unrecognized event type: {displayName}. Raw payload remains inspectable below.
        </p>
      )}

      <div className="event-card__body">
        <dl className="event-card__fields">
          <div className="event-card__field">
            <dt>Contract</dt>
            <IdValue value={event.contractAddress} label="contract address" />
          </div>

          {event.txHash && (
            <div className="event-card__field">
              <dt>Tx Hash</dt>
              <dd className="event-card__id-value" title={event.txHash}>
                <span className="event-card__id-text">{shortenAddress(event.txHash)}</span>
                <CopyButton value={event.txHash} label="transaction hash" size="xs" />
                <CopyButton value={event.txHash} label="tx hash" size="xs" />
                {explorerUrl && (
                  <a
                    className="event-card__explorer-link"
                    href={explorerUrl}
                    {...EXTERNAL_LINK_PROPS}
                  >
                    View on Stellar Explorer
                  </a>
                )}
              </dd>
            </div>
          )}

          <div className="event-card__field">
            <dt>Ledger</dt>
            <dd data-raw={event.ledger}>{formatNumber(event.ledger, locale)}</dd>
          </div>

          <div className="event-card__field">
            <dt>Value</dt>
            <dd className="event-card__payload" title={payloadPreviewText(event.value)}>
              {payloadPreviewText(event.value)}
            <dd className="event-card__payload" data-raw={event.value} title={event.value}>
              {formatNumber(event.value, locale)}
              <CopyButton value={event.value} label="value" size="xs" />
            </dd>
          </div>

          {topics.length > 0 && (
            <div className="event-card__field">
              <dt>Topics</dt>
              <dd>
                <ul className="event-card__topics">
                  {topics.map((t, i) => (
                    <li key={i} className="event-card__topic-item">
                      {String(t)}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          )}

          <div className="event-card__field">
            <dt>Received</dt>
            <dd data-raw={event.receivedAt}>{formatTimestamp(event.receivedAt, timeZone, locale)}</dd>
          </div>

          <div className="event-card__field">
            <dt>Received (UTC)</dt>
            <dd>
              <code>{formatUtcTimestamp(event.receivedAt)}</code>
            </dd>
          </div>

          <div className="event-card__field">
            <dt>Event ID</dt>
            <IdValue value={event.eventId} label="event ID" />
          </div>
        </dl>
      </div>

      <div className="event-card__actions event-card__actions--no-print">
        <button type="button" className="event-card__print-button" onClick={() => window.print()}>
          Print details
        </button>
      </div>

      <PrintableEventDetails event={event} />
    </Wrapper>
  );
}

export const EventCard = memo(function EventCard({
  event,
  variant = 'compact',
  isLoading = false,
  onClick,
}: EventCardProps) {
  if (isLoading) {
    return <LoadingCard variant={variant} />;
  }

  if (!event) {
    return null;
  }

  if (variant === 'expanded') {
    return <ExpandedCard event={event} onClick={onClick} />;
  }

  return <CompactCard event={event} onClick={onClick} />;
});
