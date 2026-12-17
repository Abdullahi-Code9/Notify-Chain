import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { EventFiltersBar } from '../components/EventFiltersBar';
import { NotificationSearchBar } from '../components/NotificationSearchBar';
import { WalletConnectButton } from '../components/WalletConnectButton';
import { EventExplorerTable } from '../components/EventExplorerTable';
import { EventExplorerSkeleton } from '../components/EventExplorerSkeleton';
import { PaginationControls } from '../components/PaginationControls';
import { NotificationDetailsDrawer } from '../components/NotificationDetailsDrawer';
import { IndexingHealthPanel } from '../components/IndexingHealthPanel';
import { NetworkHealthWidget } from '../components/NetworkHealthWidget';
import { resolveNetworkHealthUrl } from '../utils/networkHealth';
import { NotificationHealthPanel } from '../components/NotificationHealthPanel';
import { NotificationSummaryPanel } from '../components/NotificationSummaryPanel';
import { EventActivityChart } from '../components/EventActivityChart';
import { DeliveryHeatmap } from '../components/DeliveryHeatmap';
import { EmptyState } from '../components/EmptyState';
import { WidgetLayoutPanel } from '../components/WidgetLayoutPanel';
import {
  loadDashboardWidgetLayout,
  visibleDashboardWidgets,
  type DashboardWidgetId,
  type DashboardWidgetLayout,
} from '../utils/dashboardWidgetLayout';
import { EventActivityChart } from '../components/EventActivityChart';
import { DashboardActivityTimeline } from '../components/DashboardActivityTimeline';
import { DashboardViewPreferences } from '../components/DashboardViewPreferences';
import {
  useEventFilters,
  useEventLoadingState,
  useFilteredEvents,
} from '../hooks/useEventSelectors';
import { useEventStore } from '../store/eventStore';
import { fetchEvents, fetchStatus, type ContractStatus } from '../services/eventsApi';
import {
  computeEventActivity,
  DEFAULT_EVENT_ACTIVITY_RANGE,
  EVENT_ACTIVITY_RANGES,
  type EventActivityRange,
} from '../utils/eventActivityData';
import { resolveIndexingHealthUrl } from '../services/indexingHealthApi';
import { resolveNotificationHealthUrl } from '../services/notificationHealthApi';
import { generateMockEvents } from '../utils/eventData';
import { restoreWalletSession } from '../services/wallet';
import type { BlockchainEvent } from '../types/event';
import { useWalletAccountSync } from '../hooks/useWalletAccountSync';
import { parseSelectedEventId, buildEventDetailHash } from '../utils/eventUrlState';
import { EVENT_ID_PARAM, resolveEventRoute } from '../utils/eventUrlState';
import { EventActivityChart } from '../components/EventActivityChart';
import { parseSelectedEventId } from '../utils/eventUrlState';
import {
  computeEventActivity,
  DEFAULT_EVENT_ACTIVITY_RANGE,
  EVENT_ACTIVITY_RANGES,
  type EventActivityRange,
} from '../utils/eventActivityData';
import {
  DEFAULT_DASHBOARD_PREFERENCES,
  loadDashboardPreferences,
  saveDashboardPreferences,
  type DashboardPreferences,
} from '../utils/dashboardPreferences';

const DEFAULT_EVENT_COUNT = 5000;
const DEFAULT_LIMIT = 12;
const API_URL = import.meta.env.VITE_EVENTS_API_URL ?? 'http://localhost:8787/api/events';
const POLL_INTERVAL_MS = 15_000;
const LISTENER_BASE_URL = API_URL.replace('/api/events', '');
const INDEXING_HEALTH_URL =
  import.meta.env.VITE_INDEXING_HEALTH_URL ?? resolveIndexingHealthUrl(API_URL);
const NETWORK_HEALTH_URL =
  import.meta.env.VITE_NETWORK_HEALTH_URL ?? resolveNetworkHealthUrl(API_URL);
const NOTIFICATION_HEALTH_URL =
  import.meta.env.VITE_NOTIFICATION_HEALTH_URL ?? resolveNotificationHealthUrl(API_URL);

const ACTIVITY_RANGE_LABELS: Record<EventActivityRange, string> = {
  '1h': 'the last hour',
  '6h': 'the last 6 hours',
  '24h': 'the last 24 hours',
  '7d': 'the last 7 days',
};

function parsePageParam(search: string) {
  const params = new URLSearchParams(search);
  const value = Number(params.get('page'));
  return Number.isInteger(value) && value > 0 ? value : 1;
}

function parseLimitParam(search: string) {
  const params = new URLSearchParams(search);
  const value = Number(params.get('limit'));
  return Number.isInteger(value) && value > 0 ? value : DEFAULT_LIMIT;
}

function replaceSelectedEventInUrl(eventId: string | null) {
  const url = new URL(window.location.href);
  if (eventId) {
    url.searchParams.set(EVENT_ID_PARAM, eventId);
  } else {
    url.searchParams.delete(EVENT_ID_PARAM);
  }
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

export function EventExplorerPage() {
  const initialSearch = typeof window !== 'undefined' ? window.location.search : '';
  const [page, setPage] = useState(() => parsePageParam(initialSearch));
  const [limit, setLimit] = useState(() => parseLimitParam(initialSearch));
  const [selectedNotification, setSelectedNotification] = useState<BlockchainEvent | null>(null);
  const [contractStatuses, setContractStatuses] = useState<ContractStatus[]>([]);
  const [activityRange, setActivityRange] = useState<EventActivityRange>(
    DEFAULT_EVENT_ACTIVITY_RANGE,
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  // Operator-customizable widget order/visibility (#1280).
  const [widgetLayout, setWidgetLayout] =
    useState<DashboardWidgetLayout>(loadDashboardWidgetLayout);
  // Event id from a shared link that does not match any loaded event (#1153).
  const [missingEventId, setMissingEventId] = useState<string | null>(null);
  const [dashboardPreferences, setDashboardPreferences] =
    useState<DashboardPreferences>(loadDashboardPreferences);

  const events = useEventStore((state) => state.events);
  const setEvents = useEventStore((state) => state.setEvents);
  const setLoading = useEventStore((state) => state.setLoading);
  const setError = useEventStore((state) => state.setError);
  const markSyncSuccess = useEventStore((state) => state.markSyncSuccess);
  const markSyncFailure = useEventStore((state) => state.markSyncFailure);
  const setSearch = useEventStore((state) => state.setSearch);
  const setContractFilter = useEventStore((state) => state.setContractFilter);
  const setEventTypeFilter = useEventStore((state) => state.setEventTypeFilter);
  const setStatusFilter = useEventStore((state) => state.setStatusFilter);
  const setTxHashFilter = useEventStore((state) => state.setTxHashFilter);
  const setDateFrom = useEventStore((state) => state.setDateFrom);
  const setDateTo = useEventStore((state) => state.setDateTo);
  const setCategoryFilter = useEventStore((state) => state.setCategoryFilter);
  const setSortBy = useEventStore((state) => state.setSortBy);
  // Re-fetch whenever lastFetchedAt is reset to 0 (via invalidateEvents()) so
  // that a successful blockchain status-change transaction is reflected on the
  // next render cycle without requiring a full hard refresh.
  const lastFetchedAt = useEventStore((state) => state.lastFetchedAt);
  const { isLoading, error } = useEventLoadingState();
  const isInitialLoading = isLoading || (lastFetchedAt === 0 && !error);
  const filters = useEventFilters();
  const filteredEvents = useFilteredEvents();

  useEffect(() => {
    restoreWalletSession();
  }, []);

  useEffect(() => {
    // Guard: skip the re-fetch if we already have fresh data from this session.
    // lastFetchedAt === 0 means either first load or an explicit cache
    // invalidation (e.g. after a blockchain transaction mutated notification state).
    if (lastFetchedAt !== 0) {
      return;
    }

    let cancelled = false;

    async function loadEvents() {
      setLoading(true);
      setError(null);

      try {
        const remoteEvents = await fetchEvents(API_URL);
        if (!cancelled) {
          setEvents(remoteEvents);
          setError(null);
          markSyncSuccess();
        }
      } catch {
      } catch (requestError) {
        if (!cancelled) {
          setEvents(generateMockEvents(DEFAULT_EVENT_COUNT));
          const message =
            requestError instanceof Error ? requestError.message : String(requestError);
          setError(`Listener API unavailable (${message}) — showing mock events for demo.`);
          markSyncFailure(message);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    async function loadStatus() {
      try {
        const status = await fetchStatus(LISTENER_BASE_URL);
        if (!cancelled) {
          setContractStatuses(status.contracts);
        }
      } catch {
        // Ignore status fetch errors, just don't show status
      }
    }

    loadEvents();
    loadStatus();

    // Poll for status updates so delivered/failed notifications are reflected
    // without requiring a manual page refresh.
    const intervalId = setInterval(async () => {
      setIsRefreshing(true);
      setRefreshError(null);
      try {
        const remoteEvents = await fetchEvents(API_URL);
        if (!cancelled) {
          setEvents(remoteEvents);
          setError(null);
          markSyncSuccess();
        }
      } catch (requestError) {
        if (!cancelled) {
          const message =
            requestError instanceof Error ? requestError.message : String(requestError);
          setRefreshError(`Background refresh failed: ${message}`);
          markSyncFailure(message);
        }
      } finally {
        if (!cancelled) {
          setIsRefreshing(false);
        }
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [lastFetchedAt, markSyncFailure, markSyncSuccess, setError, setEvents, setLoading]);
      if (intervalId) clearInterval(intervalId);
      clearInterval(intervalId);
    };
  }, [setEvents, setError, markSyncSuccess, markSyncFailure]);

  // Clear stale events and re-fetch whenever the connected wallet address
  // changes (switch or disconnect). This is the fix for issue #175.
  useWalletAccountSync(() => {
    setEvents([]);
    setError(null);
    setPage(1);

    setLoading(true);
    fetchEvents(API_URL)
      .then((remoteEvents) => {
        setEvents(remoteEvents);
        markSyncSuccess();
      })
      .catch(() => {
      .catch((requestError) => {
        setEvents(generateMockEvents(DEFAULT_EVENT_COUNT));
        const message = requestError instanceof Error ? requestError.message : String(requestError);
        setError(`Listener API unavailable (${message}) — showing mock events for demo.`);
        markSyncFailure(message);
      })
      .finally(() => {
        setLoading(false);
      });
  });

  const pageCount = useMemo(
    () => Math.max(1, Math.ceil(filteredEvents.length / limit)),
    [filteredEvents.length, limit],
  );

  useEffect(() => {
    if (page > pageCount) {
      setPage(pageCount);
    }
  }, [pageCount, page]);

  useEffect(() => {
    setPage(1);
  }, [
    filters.search,
    filters.contractAddress,
    filters.eventType,
    filters.category,
    filters.status,
    filters.dateFrom,
    filters.dateTo,
    filters.txHash,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const params = new URLSearchParams(window.location.search);
    params.set('page', String(page));
    params.set('limit', String(limit));

    window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`);
  }, [page, limit]);

  useEffect(() => {
    if (lastFetchedAt === 0) {
      return;
    }

    // Direct navigation / refresh on a shared event link (#1153). The event is
    // looked up by id once events have loaded; an unknown or malformed id gets
    // a not-found message instead of silently opening the list.
    const route = resolveEventRoute(window.location.search, events, !isLoading);
    switch (route.kind) {
      case 'none':
        setSelectedNotification(null);
        setMissingEventId(null);
        break;
      case 'found':
        setSelectedNotification(route.event);
        setMissingEventId(null);
        break;
      case 'invalid':
      case 'not-found':
        setSelectedNotification(null);
        setMissingEventId(route.eventId);
        break;
      case 'pending':
        break;
    }
  }, [events, lastFetchedAt, isLoading]);

  useEffect(() => {
    const handlePopState = () => {
      const route = resolveEventRoute(window.location.search, events, true);
      setSelectedNotification(route.kind === 'found' ? route.event : null);
      setMissingEventId(
        route.kind === 'not-found' || route.kind === 'invalid' ? route.eventId : null,
      );
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [events]);

  const currentPageEvents = useMemo(() => {
    const startIndex = (page - 1) * limit;
    return filteredEvents.slice(startIndex, startIndex + limit);
  }, [filteredEvents, page, limit]);

  // Event activity buckets (#982). Computed from the same filtered dataset the
  // table renders so chart values reconcile with the underlying events.
  const eventActivity = useMemo(
    () => computeEventActivity(filteredEvents, activityRange),
    [filteredEvents, activityRange],
  );

  const fromIndex = filteredEvents.length === 0 ? 0 : (page - 1) * limit + 1;
  const toIndex = Math.min(filteredEvents.length, page * limit);

  const handleClearFilters = useCallback(() => {
    setSearch('');
    setContractFilter('all');
    setEventTypeFilter('all');
    setCategoryFilter('all');
    setStatusFilter('all');
    setTxHashFilter('');
    setDateFrom('');
    setDateTo('');
    setPage(1);
  }, [
    setCategoryFilter,
    setContractFilter,
    setDateFrom,
    setDateTo,
    setEventTypeFilter,
    setSearch,
    setStatusFilter,
    setTxHashFilter,
  ]);

  const handleRetry = useCallback(async () => {
    setIsRefreshing(true);
    setRefreshError(null);

    try {
      const remoteEvents = await fetchEvents(API_URL);
      setEvents(remoteEvents);
      markSyncSuccess();
      setError(null);
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : String(requestError);
      setRefreshError(`Manual refresh failed: ${message}`);
      markSyncFailure(message);
    } finally {
      setIsRefreshing(false);
    }
  }, [markSyncFailure, markSyncSuccess, setError, setEvents]);

  const handleSelectEvent = useCallback((event: BlockchainEvent) => {
    setMissingEventId(null);
    setSelectedNotification(event);
    replaceSelectedEventInUrl(event.eventId);
  }, []);

  const handleContractClick = useCallback((contractAddress: string) => {
    window.location.hash = `contract-detail?address=${contractAddress}`;
  }, []);

  const handleOpenEventDetail = useCallback((event: BlockchainEvent) => {
    window.location.hash = buildEventDetailHash(event.eventId);
  const handleDismissMissingEvent = useCallback(() => {
    setMissingEventId(null);
    replaceSelectedEventInUrl(null);
  }, []);

  const handleCloseDrawer = useCallback(() => {
    setSelectedNotification(null);
    replaceSelectedEventInUrl(null);
  }, []);

  const renderContractStatusWidget = useCallback(() => {
    if (contractStatuses.length === 0) {
      return null;
    }

    return (
      <section className="contract-statuses">
        <h2 className="contract-statuses__title">Contract Status</h2>
        <div className="contract-statuses__list">
          {contractStatuses.map((contract) => (
            <div key={contract.address} className="contract-status-card">
              <div className="contract-status-card__address">{contract.address}</div>
              <div
                className={`contract-status-card__badge ${contract.paused ? 'contract-status-card__badge--paused' : 'contract-status-card__badge--active'}`}
              >
                {contract.paused ? 'PAUSED' : 'ACTIVE'}
              </div>
              {contract.error && (
                <div className="contract-status-card__error">Error: {contract.error}</div>
              )}
            </div>
          ))}
        </div>
      </section>
    );
  }, [contractStatuses]);

  const renderEventActivityWidget = useCallback(
    () => (
            ))}
          </div>
        </section>
      )}
      <NetworkHealthWidget healthUrl={NETWORK_HEALTH_URL} />
      <IndexingHealthPanel healthUrl={INDEXING_HEALTH_URL} />
      <NotificationHealthPanel healthUrl={NOTIFICATION_HEALTH_URL} />
      <NotificationSummaryPanel apiUrl={NOTIFICATION_HEALTH_URL} />

      <EventFiltersBar />
      <NotificationSearchBar />

      <section className="event-activity" aria-labelledby="event-activity-heading">
        <div className="event-activity__header">
          <h2 id="event-activity-heading">Event Activity</h2>
          <div className="event-activity__range" role="group" aria-label="Activity time range">
            {EVENT_ACTIVITY_RANGES.map((range) => (
              <button
                key={range}
                type="button"
                className={`event-activity__range-button${
                  range === activityRange ? ' event-activity__range-button--active' : ''
                }`}
                aria-pressed={range === activityRange}
                onClick={() => setActivityRange(range)}
              >
                {range}
              </button>
            ))}
          </div>
        </div>

        <EventActivityChart
          buckets={eventActivity.buckets}
          isLoading={isInitialLoading}
          rangeLabel={ACTIVITY_RANGE_LABELS[activityRange]}
        />
      </section>
    ),
    [activityRange, eventActivity.buckets, isLoading],
  );

  // Widget rendering follows the operator's saved order/visibility (#1280).
  const widgetRenderers: Record<DashboardWidgetId, () => ReactNode> = useMemo(
    () => ({
      'contract-status': renderContractStatusWidget,
      'indexing-health': () => <IndexingHealthPanel healthUrl={INDEXING_HEALTH_URL} />,
      'notification-health': () => <NotificationHealthPanel healthUrl={NOTIFICATION_HEALTH_URL} />,
      'notification-summary': () => <NotificationSummaryPanel apiUrl={NOTIFICATION_HEALTH_URL} />,
      'event-activity': renderEventActivityWidget,
      'delivery-heatmap': () => <DeliveryHeatmap events={events} />,
    }),
    [events, renderContractStatusWidget, renderEventActivityWidget],
  );

  const visibleWidgets = visibleDashboardWidgets(widgetLayout);

  return (
    <main className="event-explorer-page">
      <header className="event-explorer__header">
        <div>
          <p className="event-explorer__eyebrow">Event Explorer</p>
          <h1>Smart Contract Event Log</h1>
          <p className="event-explorer__lead">
            Browse Soroban contract events across registered contracts with filters, pagination, and
            copy-to-clipboard contract metadata.
          </p>
        </div>
        <WalletConnectButton />
      </header>

      <WidgetLayoutPanel layout={widgetLayout} onChange={setWidgetLayout} />

      {visibleWidgets.map((widget) => {
        const node = widgetRenderers[widget]?.();
        return node ? (
          <div key={widget} data-widget={widget}>
            {node}
          </div>
        ) : null;
      })}

      <EventFiltersBar />
      <NotificationSearchBar />

      <DashboardViewPreferences
        preferences={dashboardPreferences}
        onChange={(preferences) => {
          setDashboardPreferences(preferences);
          saveDashboardPreferences(preferences);
        }}
        onReset={() => {
          const defaults = {
            ...DEFAULT_DASHBOARD_PREFERENCES,
            visibleColumns: [...DEFAULT_DASHBOARD_PREFERENCES.visibleColumns],
          };
          setDashboardPreferences(defaults);
          saveDashboardPreferences(defaults);
          setSortBy(defaults.defaultSort);
        }}
      />

      <DashboardActivityTimeline
        events={events}
        isLoading={isInitialLoading}
        error={error}
        onRetry={() => void handleRetry()}
        onSelectEvent={handleSelectEvent}
      />

      {error && (
        <section className="event-explorer__error-banner" role="alert">
          <div>
            <strong>Error:</strong> {error}
          </div>
          <button type="button" className="event-explorer__retry-button" onClick={handleRetry}>
            Retry
          </button>
        </section>
      )}

      {refreshError && filteredEvents.length > 0 && (
        <section
          className="event-explorer__error-banner event-explorer__error-banner--refresh"
          role="alert"
        >
          <div>
            <strong>Refresh Error:</strong> {refreshError} — existing events are still displayed.
          </div>
          <button type="button" className="event-explorer__retry-button" onClick={handleRetry}>
            Retry Refresh
          </button>
        </section>
      )}

      {missingEventId && (
        <section className="event-explorer__not-found" role="alert" aria-live="polite">
          <div>
            <strong>Event not found.</strong> No event with ID{' '}
            <code className="event-explorer__not-found-id">{missingEventId.slice(0, 80)}</code> is
            available. It may have been pruned, belong to another network or contract, or the link
            may be incomplete.
          </div>
          <button
            type="button"
            className="event-explorer__retry-button"
            onClick={handleDismissMissingEvent}
          >
            Back to all events
          </button>
        </section>
      )}

      <div className="event-explorer__status-row">
        <p className="event-explorer__summary">
          Showing {fromIndex.toLocaleString()}–{toIndex.toLocaleString()} of{' '}
          {filteredEvents.length.toLocaleString()} events
        </p>
        {(isInitialLoading || isRefreshing) && (
          <p className="event-explorer__loading-note">
            {isRefreshing && !isInitialLoading ? 'Refreshing events…' : 'Loading events…'}
          </p>
        )}
      </div>

      {isInitialLoading && filteredEvents.length === 0 ? (
        <EventExplorerSkeleton rows={Math.min(limit, 8)} />
      ) : currentPageEvents.length > 0 ? (
        <EventExplorerTable
          events={currentPageEvents}
          onSelectEvent={handleSelectEvent}
          contractStatuses={contractStatuses}
          onContractClick={handleContractClick}
          onOpenDetail={handleOpenEventDetail}
          density={dashboardPreferences.density}
          visibleColumns={dashboardPreferences.visibleColumns}
        />
      ) : (
        <EmptyState
          size="compact"
          icon="🔍"
          title="No events found"
          message="Update the search, event type, or contract filter to uncover matching Soroban contract events."
          action={{ label: 'Clear filters', onClick: handleClearFilters }}
        />
      )}

      <PaginationControls
        page={page}
        pageCount={pageCount}
        limit={limit}
        totalCount={filteredEvents.length}
        onPageChange={setPage}
        onLimitChange={setLimit}
      />

      <NotificationDetailsDrawer
        isOpen={Boolean(selectedNotification)}
        notification={selectedNotification}
        onClose={handleCloseDrawer}
      />
    </main>
  );
}
