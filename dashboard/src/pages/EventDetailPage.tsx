import { useCallback, useMemo, useState } from 'react';
import { useEventStore } from '../store/eventStore';
import { EmptyState } from '../components/EmptyState';
import { CopyButton } from '../components/CopyButton';
import { formatTimestamp } from '../utils/formatTime';
import { getEventTypePresentation } from '../utils/eventTypeMapping';
import { formatRawPayload } from '../utils/payloadViewer';

interface EventDetailRowProps {
  label: string;
  value: string;
  copyLabel?: string;
}

function EventDetailRow({ label, value, copyLabel }: EventDetailRowProps) {
  return (
    <div className="event-detail__row">
      <span className="event-detail__label">{label}</span>
      <span className="event-detail__value" title={value}>
        {value}
      </span>
      {copyLabel && <CopyButton value={value} label={copyLabel} size="xs" />}
    </div>
  );
}

function EventDetailSkeleton() {
  return (
    <div className="event-detail__skeleton" aria-busy="true" aria-label="Loading event details">
      <div className="event-detail__skeleton-title" />
      <div className="event-detail__skeleton-row" />
      <div className="event-detail__skeleton-row" />
      <div className="event-detail__skeleton-row" />
    </div>
  );
}

/**
 * Dedicated event detail view (#1279).
 *
 * Renders decoded event data, transaction information and timestamps for a
 * single event with copyable identifiers. The route is deep-linkable via
 * `#event-detail?eventId=…`, so operators can navigate straight to an event
 * from the explorer, a shared link or a contract detail page.
 */
export function EventDetailPage({ eventId }: { eventId: string }) {
  const events = useEventStore((state) => state.events);
  const lastFetchedAt = useEventStore((state) => state.lastFetchedAt);
  const setTxHashFilter = useEventStore((state) => state.setTxHashFilter);
  const [isRawView, setIsRawView] = useState(false);

  const event = useMemo(
    () => events.find((candidate) => candidate.eventId === eventId) ?? null,
    [events, eventId],
  );

  const handleViewContract = useCallback((contractAddress: string) => {
    window.location.hash = `contract-detail?address=${encodeURIComponent(contractAddress)}`;
  }, []);

  const handleFilterByTransaction = useCallback(
    (txHash: string) => {
      setTxHashFilter(txHash);
      window.location.hash = 'explorer';
    },
    [setTxHashFilter],
  );

  const handleBackToExplorer = useCallback(() => {
    window.location.hash = 'explorer';
  }, []);

  if (lastFetchedAt === 0) {
    return (
      <main className="event-detail-page">
        <EventDetailSkeleton />
      </main>
    );
  }

  if (!event) {
    return (
      <main className="event-detail-page">
        <EmptyState
          icon="🔎"
          title="Event not found"
          message={`No event matches the identifier "${eventId}". It may have scrolled out of the loaded window — return to the explorer to reload recent events.`}
          action={{ label: 'Back to Event Explorer', onClick: handleBackToExplorer }}
        />
      </main>
    );
  }

  const presentation = getEventTypePresentation(event.eventName ?? event.type);
  const title = event.eventName ?? event.type;
  const payload = formatRawPayload(event.value);
  const receivedIso = new Date(event.receivedAt).toISOString();
  const topics = Array.isArray(event.topic) ? event.topic : [];

  return (
    <main className="event-detail-page">
      <header className="event-detail__header">
        <div>
          <p className="event-detail__eyebrow">Event Detail</p>
          <h1 className="event-detail__title">{title}</h1>
          <div className="event-detail__badges">
            <span className={`event-card__badge ${presentation.badgeClass}`}>
              {presentation.label}
            </span>
            <span className="event-detail__category">Category: {presentation.category}</span>
          </div>
        </div>
        <div className="event-detail__header-actions">
          <button
            type="button"
            className="event-detail__link-button"
            onClick={handleBackToExplorer}
          >
            Back to Event Explorer
          </button>
        </div>
      </header>

      <section className="event-detail__section" aria-labelledby="event-detail-overview">
        <h2 id="event-detail-overview" className="event-detail__section-title">
          Event Overview
        </h2>
        <EventDetailRow label="Event ID" value={event.eventId} copyLabel="event ID" />
        <div className="event-detail__row">
          <span className="event-detail__label">Contract</span>
          <span className="event-detail__value" title={event.contractAddress}>
            {event.contractAddress}
          </span>
          <CopyButton value={event.contractAddress} label="contract address" size="xs" />
          <button
            type="button"
            className="event-detail__link-button"
            onClick={() => handleViewContract(event.contractAddress)}
          >
            View contract
          </button>
        </div>
        <EventDetailRow label="Event type" value={event.type} />
        <EventDetailRow label="Category" value={presentation.category} />
        <EventDetailRow label="Ledger" value={event.ledger.toLocaleString()} />
        <div className="event-detail__row event-detail__row--stack">
          <span className="event-detail__label">Received</span>
          <span className="event-detail__value">{formatTimestamp(event.receivedAt)}</span>
          <span className="event-detail__muted">{receivedIso}</span>
          <CopyButton value={receivedIso} label="received timestamp" size="xs" />
        </div>
        {event.notificationStatus && (
          <EventDetailRow label="Notification status" value={event.notificationStatus} />
        )}
      </section>

      <section className="event-detail__section" aria-labelledby="event-detail-transaction">
        <h2 id="event-detail-transaction" className="event-detail__section-title">
          Transaction
        </h2>
        {event.txHash ? (
          <div className="event-detail__row event-detail__row--stack">
            <span className="event-detail__label">Transaction hash</span>
            <span className="event-detail__value event-detail__value--wrap" title={event.txHash}>
              {event.txHash}
            </span>
            <div className="event-detail__row-actions">
              <CopyButton value={event.txHash} label="transaction hash" size="xs" />
              <button
                type="button"
                className="event-detail__link-button"
                onClick={() => handleFilterByTransaction(event.txHash!)}
              >
                Filter explorer by this transaction
              </button>
            </div>
          </div>
        ) : (
          <p className="event-detail__muted">This event was not tied to a transaction hash.</p>
        )}
        <EventDetailRow
          label="Related notification"
          value={event.relatedNotificationId ?? '—'}
          copyLabel={event.relatedNotificationId ? 'related notification id' : undefined}
        />
      </section>

      <section className="event-detail__section" aria-labelledby="event-detail-decoded">
        <h2 id="event-detail-decoded" className="event-detail__section-title">
          Decoded Event Data
        </h2>
        <div className="event-detail__row event-detail__row--stack">
          <span className="event-detail__label">Topics</span>
          {topics.length > 0 ? (
            <ul className="event-detail__topics">
              {topics.map((topic, index) => (
                <li key={index} className="event-detail__topic-item">
                  <code>{String(topic)}</code>
                </li>
              ))}
            </ul>
          ) : (
            <span className="event-detail__muted">No topics were emitted.</span>
          )}
        </div>
        <div className="event-detail__row event-detail__row--stack">
          <div className="event-detail__payload-header">
            <span className="event-detail__label">Payload</span>
            <button
              type="button"
              className="event-detail__link-button"
              onClick={() => setIsRawView((previous) => !previous)}
              aria-pressed={isRawView}
            >
              {isRawView ? 'Show formatted payload' : 'Show raw payload'}
            </button>
          </div>
          <pre
            className={
              isRawView
                ? 'event-detail__payload event-detail__payload--raw'
                : 'event-detail__payload'
            }
            aria-label={isRawView ? 'Raw event payload' : 'Formatted event payload'}
          >
            {isRawView ? String(event.value) : payload.formatted}
          </pre>
          {payload.hasRedactions && (
            <p className="event-detail__muted">Sensitive configuration values were redacted.</p>
          )}
        </div>
      </section>
    </main>
  );
}
