import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { EventDetailPage } from './EventDetailPage';
import { EventExplorerCard } from '../components/EventExplorerCard';
import { NotificationDetailsDrawer } from '../components/NotificationDetailsDrawer';
import { resolveTabFromHash } from '../components/MobileNavDrawer';
import { useEventStore } from '../store/eventStore';
import { buildEventDetailHash, parseEventIdFromDetailHash } from '../utils/eventUrlState';
import type { BlockchainEvent } from '../types/event';

expect.extend(toHaveNoViolations);

const CONTRACT = 'CCDETAILDETAILDETAILDETAILDETAILDETAILDET';
const TX_HASH = 'tx-detail-hash-abcdef1234';

function makeEvent(overrides: Partial<BlockchainEvent> = {}): BlockchainEvent {
  return {
    eventId: 'evt-detail-1',
    contractAddress: CONTRACT,
    eventName: 'TaskCreated',
    type: 'contract',
    ledger: 987_654,
    topic: ['topic-one', 'topic-two'],
    value: '{"detail":{"message":"hello"},"count":2}',
    txHash: TX_HASH,
    receivedAt: Date.parse('2026-02-03T04:05:06.000Z'),
    ...overrides,
  };
}

function seedStore(events: BlockchainEvent[], lastFetchedAt = 1) {
  useEventStore.setState({
    events,
    lastFetchedAt,
    filters: {
      search: '',
      contractAddress: 'all',
      eventType: 'all',
      category: 'all',
      status: 'all',
      dateFrom: '',
      dateTo: '',
      txHash: '',
      sortBy: 'newest',
    },
  });
}

beforeEach(() => {
  window.location.hash = '';
  seedStore([makeEvent()]);
});

afterEach(() => {
  window.location.hash = '';
});

describe('event detail route helpers (#1279)', () => {
  it('round-trips event ids through the detail hash', () => {
    const hash = buildEventDetailHash('evt-detail-1');
    expect(hash).toBe('event-detail?eventId=evt-detail-1');
    expect(parseEventIdFromDetailHash(`#${hash}`)).toBe('evt-detail-1');
    expect(parseEventIdFromDetailHash('#explorer')).toBeNull();
    expect(parseEventIdFromDetailHash('')).toBeNull();
  });

  it('resolves parameterized detail routes to their hidden tabs', () => {
    expect(resolveTabFromHash('explorer')).toBe('explorer');
    expect(resolveTabFromHash('contract-detail?address=CCABC')).toBe('contract-detail');
    expect(resolveTabFromHash('event-detail?eventId=evt-9')).toBe('event-detail');
    expect(resolveTabFromHash('unknown-route')).toBeNull();
    expect(resolveTabFromHash('')).toBeNull();
  });
});

describe('EventDetailPage (#1279)', () => {
  it('renders decoded data, transaction info and timestamps with copy actions', async () => {
    const { container } = render(<EventDetailPage eventId="evt-detail-1" />);

    expect(screen.getByRole('heading', { name: 'TaskCreated' })).toBeInTheDocument();
    expect(screen.getByText('Event Overview')).toBeInTheDocument();
    expect(screen.getByText('Transaction')).toBeInTheDocument();
    expect(screen.getByText('Decoded Event Data')).toBeInTheDocument();

    // Raw and formatted payload views are both reachable.
    expect(container.querySelector('.event-detail__payload')).toHaveTextContent('"message"');
    fireEvent.click(screen.getByRole('button', { name: /show raw payload/i }));
    expect(container.querySelector('.event-detail__payload--raw')).toHaveTextContent(
      '{"detail":{"message":"hello"},"count":2}',
    );

    // Transaction hash is shown in full and copyable.
    expect(screen.getByTitle(TX_HASH)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /copy transaction hash/i })).toBeInTheDocument();

    // Timestamps expose both formatted and ISO representations.
    expect(container.querySelector('.event-detail__muted')).toHaveTextContent(
      '2026-02-03T04:05:06.000Z',
    );

    // Decoded topics are listed.
    expect(screen.getByText('topic-one')).toBeInTheDocument();
    expect(screen.getByText('topic-two')).toBeInTheDocument();

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('navigates to the contract detail route and tx-hash-filtered explorer', () => {
    render(<EventDetailPage eventId="evt-detail-1" />);

    fireEvent.click(screen.getByRole('button', { name: /view contract/i }));
    expect(window.location.hash).toBe(`#contract-detail?address=${CONTRACT}`);

    window.location.hash = '';
    fireEvent.click(screen.getByRole('button', { name: /filter explorer by this transaction/i }));
    expect(window.location.hash).toBe('#explorer');
    expect(useEventStore.getState().filters.txHash).toBe(TX_HASH);
  });

  it('shows a loading skeleton while events are still being fetched', () => {
    seedStore([makeEvent()], 0);

    const { container } = render(<EventDetailPage eventId="evt-detail-1" />);
    expect(container.querySelector('.event-detail__skeleton')).toBeTruthy();
  });

  it('renders a recoverable empty state for unknown event ids', () => {
    seedStore([makeEvent()]);

    render(<EventDetailPage eventId="evt-missing" />);

    expect(screen.getByText('Event not found')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /back to event explorer/i }));
    expect(window.location.hash).toBe('#explorer');
  });
});

describe('event detail navigation affordances (#1279)', () => {
  it('exposes a per-row detail button that deep-links to the route', () => {
    const event = makeEvent();

    render(
      <EventExplorerCard
        event={event}
        onOpenDetail={(selected) => {
          window.location.hash = buildEventDetailHash(selected.eventId);
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /open detail page for taskcreated/i }));
    expect(window.location.hash).toBe('#event-detail?eventId=evt-detail-1');
  });

  it('links from the drawer to the full detail view', () => {
    render(
      <NotificationDetailsDrawer isOpen={true} notification={makeEvent()} onClose={() => {}} />,
    );

    fireEvent.click(screen.getByRole('button', { name: /open full detail view/i }));
    expect(window.location.hash).toBe('#event-detail?eventId=evt-detail-1');
  });
});
