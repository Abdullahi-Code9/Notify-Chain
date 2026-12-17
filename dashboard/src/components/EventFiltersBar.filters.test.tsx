import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderHook } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { EventFiltersBar } from './EventFiltersBar';
import { ActiveFilterChips } from './ActiveFilterChips';
import { useFilteredEvents } from '../hooks/useEventSelectors';
import { useEventStore } from '../store/eventStore';
import { filterEvents, getEventCategory } from '../utils/eventData';
import type { BlockchainEvent, EventFilters } from '../types/event';

expect.extend(toHaveNoViolations);

const CONTRACT_ONE = 'CCONEONEONEONEONEONEONEONEONEONEONEONE';
const CONTRACT_TWO = 'CCTWOTWOTWOTWOTWOTWOTWOTWOTWOTWOTWOTWO';

function makeEvent(overrides: Partial<BlockchainEvent>): BlockchainEvent {
  return {
    eventId: 'evt-base',
    eventName: 'TaskCreated',
    type: 'contract',
    ledger: 100,
    contractAddress: CONTRACT_ONE,
    topic: [],
    value: '{}',
    txHash: 'tx-alpha',
    receivedAt: Date.now(),
    ...overrides,
  } as BlockchainEvent;
}

const EVENTS: BlockchainEvent[] = [
  makeEvent({
    eventId: 'evt-notification',
    eventName: 'TaskCreated',
    contractAddress: CONTRACT_ONE,
    txHash: 'tx-alpha',
    read: true,
  }),
  makeEvent({
    eventId: 'evt-admin',
    eventName: 'DisputeRaised',
    contractAddress: CONTRACT_TWO,
    txHash: 'tx-beta',
    read: false,
  }),
  makeEvent({
    eventId: 'evt-financial',
    eventName: 'Withdrawal',
    contractAddress: CONTRACT_ONE,
    txHash: 'tx-gamma',
    read: false,
  }),
  makeEvent({
    eventId: 'evt-notification-two',
    eventName: 'NotificationScheduled',
    contractAddress: CONTRACT_TWO,
    txHash: 'tx-delta',
    read: false,
  }),
];

const FRESH_FILTERS: EventFilters = {
  search: '',
  contractAddress: 'all',
  eventType: 'all',
  category: 'all',
  status: 'all',
  dateFrom: '',
  dateTo: '',
  txHash: '',
  sortBy: 'newest',
};

function seedStore(filters: Partial<EventFilters> = {}) {
  useEventStore.setState({
    events: EVENTS,
    filters: { ...FRESH_FILTERS, ...filters },
  });
}

beforeEach(() => {
  localStorage.clear();
  seedStore();
});

describe('event category filtering (#1278)', () => {
  it('derives presentation categories with a safe fallback', () => {
    expect(EVENTS.map((event) => getEventCategory(event))).toEqual([
      'Notification',
      'Admin',
      'Financial',
      'Notification',
    ]);
  });

  it('filters by category on its own', () => {
    const admin = filterEvents(EVENTS, '', 'all', 'all', 'all', '', '', '', 'newest', 'Admin');
    expect(admin.map((event) => event.eventId)).toEqual(['evt-admin']);
  });

  it('combines category, contract, event type and transaction hash filters', () => {
    const combined = filterEvents(
      EVENTS,
      '',
      CONTRACT_ONE,
      'TaskCreated',
      'all',
      '',
      '',
      '',
      'newest',
      'Notification',
    );
    expect(combined.map((event) => event.eventId)).toEqual(['evt-notification']);

    const byTxHash = filterEvents(EVENTS, '', 'all', 'all', 'all', '', '', 'beta', 'newest', 'all');
    expect(byTxHash.map((event) => event.eventId)).toEqual(['evt-admin']);
  });

  it('updates filtered results reactively through the store hook', () => {
    seedStore({ contractAddress: CONTRACT_ONE, category: 'Notification' });

    const { result, rerender } = renderHook(() => useFilteredEvents());
    expect(result.current.map((event) => event.eventId)).toEqual(['evt-notification']);

    useEventStore.getState().setContractFilter('all');
    rerender();
    expect(result.current.map((event) => event.eventId)).toEqual([
      'evt-notification',
      'evt-notification-two',
    ]);

    useEventStore.getState().setCategoryFilter('all');
    rerender();
    expect(result.current).toHaveLength(4);
  });
});

describe('active filter chips (#1278)', () => {
  it('renders no chips when no filters constrain the dataset', () => {
    const { container } = render(<ActiveFilterChips />);
    expect(container.querySelector('.event-filters__chips')).toBeNull();
  });

  it('shows every active filter as a removable chip', () => {
    seedStore({
      contractAddress: CONTRACT_ONE,
      category: 'Notification',
      eventType: 'TaskCreated',
      txHash: 'alpha',
      status: 'unread',
    });

    render(<ActiveFilterChips />);

    expect(screen.getByText(/Contract:/i)).toBeInTheDocument();
    expect(screen.getByText(/Category:/i)).toBeInTheDocument();
    expect(screen.getByText(/Event type:/i)).toBeInTheDocument();
    expect(screen.getByText(/Transaction hash:/i)).toBeInTheDocument();
    expect(screen.getByText(/Status:/i)).toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Remove Contract filter' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Category filter' })).toBeInTheDocument();
  });

  it('clears a single filter dimension from its chip', async () => {
    seedStore({ contractAddress: CONTRACT_ONE, category: 'Notification' });

    render(<EventFiltersBar />);

    const { result, rerender } = renderHook(() => useFilteredEvents());
    expect(result.current.map((event) => event.eventId)).toEqual(['evt-notification']);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Contract filter' }));

    await waitFor(() => {
      rerender();
      expect(result.current.map((event) => event.eventId)).toEqual([
        'evt-notification',
        'evt-notification-two',
      ]);
    });
    expect(useEventStore.getState().filters.contractAddress).toBe('all');
    expect(useEventStore.getState().filters.category).toBe('Notification');
  });

  it('clears every active filter with the single clear-all control', () => {
    seedStore({
      search: 'task',
      contractAddress: CONTRACT_ONE,
      category: 'Notification',
      eventType: 'TaskCreated',
      txHash: 'alpha',
      status: 'unread',
      dateFrom: '2024-01-01',
      dateTo: '2024-12-31',
    });

    render(<ActiveFilterChips />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear all active event filters' }));

    expect(useEventStore.getState().filters).toMatchObject(FRESH_FILTERS);
  });

  it('exposes the category selector in the filters bar and keeps it accessible', async () => {
    const { container } = render(<EventFiltersBar />);

    const categorySelect = screen.getByLabelText('Category');
    expect(categorySelect).toHaveValue('all');
    expect(screen.getByText('Admin')).toBeInTheDocument();
    expect(screen.getByText('Financial')).toBeInTheDocument();

    fireEvent.change(categorySelect, { target: { value: 'Admin' } });
    expect(useEventStore.getState().filters.category).toBe('Admin');

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});
