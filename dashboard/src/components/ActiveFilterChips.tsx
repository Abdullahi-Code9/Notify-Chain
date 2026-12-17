import { useCallback } from 'react';
import { useEventStore } from '../store/eventStore';
import { useEventFilters } from '../hooks/useEventSelectors';

export interface ActiveEventFilter {
  /** Stable identity for the filter dimension, e.g. "category". */
  key: string;
  /** Human-readable dimension name shown on the chip. */
  label: string;
  /** Current value shown on the chip. */
  value: string;
  /** Resets only this filter dimension. */
  clear: () => void;
}

function shortenValue(value: string, head = 10, tail = 6): string {
  if (value.length <= head + tail + 3) {
    return value;
  }
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

/**
 * Derives the currently active event filters (#1278).
 *
 * Only dimensions that actually constrain the result set produce a chip, so
 * the chip row doubles as an always-visible summary of active filters.
 */
export function useActiveEventFilters(): ActiveEventFilter[] {
  const filters = useEventFilters();
  const setSearch = useEventStore((state) => state.setSearch);
  const setContractFilter = useEventStore((state) => state.setContractFilter);
  const setEventTypeFilter = useEventStore((state) => state.setEventTypeFilter);
  const setCategoryFilter = useEventStore((state) => state.setCategoryFilter);
  const setStatusFilter = useEventStore((state) => state.setStatusFilter);
  const setTxHashFilter = useEventStore((state) => state.setTxHashFilter);
  const setDateFrom = useEventStore((state) => state.setDateFrom);
  const setDateTo = useEventStore((state) => state.setDateTo);

  const active: ActiveEventFilter[] = [];

  if (filters.search.trim() !== '') {
    active.push({
      key: 'search',
      label: 'Search',
      value: filters.search.trim(),
      clear: () => setSearch(''),
    });
  }

  if (filters.contractAddress !== 'all') {
    active.push({
      key: 'contract',
      label: 'Contract',
      value: shortenValue(filters.contractAddress),
      clear: () => setContractFilter('all'),
    });
  }

  if (filters.category !== 'all') {
    active.push({
      key: 'category',
      label: 'Category',
      value: filters.category,
      clear: () => setCategoryFilter('all'),
    });
  }

  if (filters.eventType !== 'all') {
    active.push({
      key: 'event-type',
      label: 'Event type',
      value: filters.eventType,
      clear: () => setEventTypeFilter('all'),
    });
  }

  if (filters.txHash && filters.txHash.trim() !== '') {
    active.push({
      key: 'tx-hash',
      label: 'Transaction hash',
      value: shortenValue(filters.txHash.trim()),
      clear: () => setTxHashFilter(''),
    });
  }

  if (filters.status !== 'all') {
    active.push({
      key: 'status',
      label: 'Status',
      value: filters.status,
      clear: () => setStatusFilter('all'),
    });
  }

  if (filters.dateFrom !== '') {
    active.push({
      key: 'date-from',
      label: 'From',
      value: filters.dateFrom,
      clear: () => setDateFrom(''),
    });
  }

  if (filters.dateTo !== '') {
    active.push({
      key: 'date-to',
      label: 'To',
      value: filters.dateTo,
      clear: () => setDateTo(''),
    });
  }

  return active;
}

/**
 * Active-filter chip row (#1278).
 *
 * Each active filter is visible as a chip with its own remove button, plus a
 * single control clearing every filter at once. Filter changes happen in the
 * shared event store, so results update reactively without page reloads.
 */
export function ActiveFilterChips() {
  const activeFilters = useActiveEventFilters();
  const setSearch = useEventStore((state) => state.setSearch);
  const setContractFilter = useEventStore((state) => state.setContractFilter);
  const setEventTypeFilter = useEventStore((state) => state.setEventTypeFilter);
  const setCategoryFilter = useEventStore((state) => state.setCategoryFilter);
  const setStatusFilter = useEventStore((state) => state.setStatusFilter);
  const setTxHashFilter = useEventStore((state) => state.setTxHashFilter);
  const setDateFrom = useEventStore((state) => state.setDateFrom);
  const setDateTo = useEventStore((state) => state.setDateTo);

  const handleClearAll = useCallback(() => {
    setSearch('');
    setContractFilter('all');
    setEventTypeFilter('all');
    setCategoryFilter('all');
    setStatusFilter('all');
    setTxHashFilter('');
    setDateFrom('');
    setDateTo('');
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

  if (activeFilters.length === 0) {
    return null;
  }

  return (
    <section className="event-filters__chips" aria-label="Active event filters">
      <ul className="event-filters__chip-list" role="list">
        {activeFilters.map((filter) => (
          <li key={filter.key} className="filter-chip">
            <span className="filter-chip__label">
              {filter.label}: <strong>{filter.value}</strong>
            </span>
            <button
              type="button"
              className="filter-chip__remove"
              onClick={filter.clear}
              aria-label={`Remove ${filter.label} filter`}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="event-filters__clear-all"
        onClick={handleClearAll}
        aria-label="Clear all active event filters"
      >
        Clear all filters
      </button>
    </section>
  );
}
