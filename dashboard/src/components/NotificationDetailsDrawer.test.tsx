import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { NotificationDetailsDrawer } from './NotificationDetailsDrawer';
import type { BlockchainEvent } from '../types/event';

function makeNotification(overrides: Partial<BlockchainEvent> = {}): BlockchainEvent {
  return {
    eventId: 'evt-1',
    contractAddress: 'GABCDEF',
    eventName: 'TaskCreated',
    ledger: 123,
    type: 'contract',
    topic: [],
    value: '42',
    txHash: 'TXHASH123',
    receivedAt: Date.now(),
    ...overrides,
  };
}

describe('NotificationDetailsDrawer', () => {
  it('mounts and renders core notification metadata', async () => {
    const notification = makeNotification();
    const onClose = jest.fn();

    render(
      <NotificationDetailsDrawer isOpen={true} notification={notification} onClose={onClose} />,
    );

    expect(screen.getByRole('dialog', { name: 'Notification details' })).toBeInTheDocument();
    expect(screen.getByText('Sender Details')).toBeInTheDocument();
    expect(screen.getByText('Blockchain Context')).toBeInTheDocument();
    expect(screen.getByText('Notification Status History')).toBeInTheDocument();

    expect(screen.getByText('Ledger')).toBeInTheDocument();
    expect(screen.getByText('123')).toBeInTheDocument();
    expect(screen.getByText('TXHASH123')).toBeInTheDocument();
  });

  it('calls onClose when the close button is clicked', () => {
    const notification = makeNotification();
    const onClose = jest.fn();

    render(
      <NotificationDetailsDrawer isOpen={true} notification={notification} onClose={onClose} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Close drawer' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders status history from metadata and guards clipboard exceptions', async () => {
    const notification = makeNotification({ contractAddress: 'GABCDEF', txHash: 'TXHASH123' });
    const onClose = jest.fn();

    Object.assign(navigator, {
      clipboard: {
        writeText: jest.fn().mockRejectedValue(new Error('Denied')),
      },
    });

    render(
      <NotificationDetailsDrawer
        isOpen={true}
        notification={notification}
        onClose={onClose}
        fetchMetadata={async () => ({
          sender: { address: 'GABCDEF', metadata: { note: 'unit-test' } },
          statusHistory: [
            { label: 'Queued', timestampMs: 1, detail: 'Enqueued for delivery' },
            { label: 'Delivered', timestampMs: 2, detail: 'Sent successfully' },
          ],
        })}
      />,
    );

    expect(await screen.findByText('Queued')).toBeInTheDocument();
    expect(await screen.findByText('Delivered')).toBeInTheDocument();
    expect(await screen.findByText('unit-test')).toBeInTheDocument();

    const txHashRow = screen.getByTitle('TXHASH123').closest('.drawer__row')!;
    fireEvent.click(txHashRow.querySelector('button')!);
    expect(await screen.findByText('Copy failed')).toBeInTheDocument();
  });

  it('shows an error fallback when metadata fetch fails', async () => {
    const notification = makeNotification();

    render(
      <NotificationDetailsDrawer
        isOpen={true}
        notification={notification}
        onClose={() => {}}
        fetchMetadata={async () => {
          throw new Error('boom');
        }}
      />,
    );

    expect(await screen.findByText(/Failed to load details: boom/i)).toBeInTheDocument();
  });

  it('renders Notification ID row with copy button when relatedNotificationId is present', () => {
    const notification = makeNotification({ relatedNotificationId: 'notif-42' });
    const onClose = jest.fn();

    render(
      <NotificationDetailsDrawer isOpen={true} notification={notification} onClose={onClose} />,
    );

    expect(screen.getByText('Notification ID')).toBeInTheDocument();
    // The shortened version should be displayed
    expect(screen.getByTitle('notif-42')).toBeInTheDocument();
    // A copy button for the Notification ID should be present
    const copyButtons = screen.getAllByRole('button', { name: /^Copy/ });
    expect(copyButtons.length).toBeGreaterThanOrEqual(1);
  });

  it('renders nested payload values in an expandable structured view', () => {
    const longPayload = '{"detail":{"message":"hello"},"items":[1,2]}';
    const notification = makeNotification({
      value: longPayload,
      txHash: 'abcdef1234567890abcdef1234567890abcdef12',
    });

    const { container } = render(
      <NotificationDetailsDrawer isOpen={true} notification={notification} onClose={() => {}} />,
    );

    // The payload viewer renders in place of the old hand-rolled tree.
    expect(container.querySelector('[aria-label="Event payload viewer: payload"]')).toBeTruthy();

    // The root node is expanded; the nested object label is visible.
    expect(container.querySelector('.payload-viewer__tree')).toBeTruthy();

    // "detail" key should be rendered as a node toggle.
    const toggles = screen.getAllByRole('button', { name: /detail/i });
    const detailToggle = toggles.find((btn) => btn.classList.contains('payload-viewer__toggle'));
    expect(detailToggle).toBeTruthy();

    // Clicking detail expands it to reveal message.
    fireEvent.click(detailToggle!);
    expect(screen.getByText('"hello"')).toBeInTheDocument();

    expect(container.querySelector('.drawer__payload')).toBeTruthy();
  });

  it('keeps close and copy actions available in the drawer chrome', () => {
    render(
      <NotificationDetailsDrawer
        isOpen={true}
        notification={makeNotification()}
        onClose={() => {}}
      />,
    );

    expect(screen.getByRole('button', { name: 'Close drawer' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Copy/ }).length).toBeGreaterThan(0);
  });

  it('does not render Notification ID row when relatedNotificationId is absent', () => {
    const notification = makeNotification();
    const onClose = jest.fn();

    render(
      <NotificationDetailsDrawer isOpen={true} notification={notification} onClose={onClose} />,
    );

    expect(screen.queryByText('Notification ID')).not.toBeInTheDocument();
  });

  it('copies notification ID to clipboard and shows toast feedback', async () => {
    Object.assign(navigator, {
      clipboard: {
        writeText: jest.fn().mockResolvedValue(undefined),
      },
    });

    const notification = makeNotification({ relatedNotificationId: 'notif-42' });
    const onClose = jest.fn();

    render(
      <NotificationDetailsDrawer isOpen={true} notification={notification} onClose={onClose} />,
    );

    // Find the Notification ID row's copy button (first copy button in Blockchain Context)
    const notifIdTitle = screen.getByTitle('notif-42');
    const notifIdRow = notifIdTitle.closest('.drawer__row')!;
    const copyBtn = notifIdRow.querySelector('button')!;
    fireEvent.click(copyBtn);

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('notif-42');
    expect(await screen.findByText('Notification ID copied')).toBeInTheDocument();
  });

  it('keeps the event detail copy workflow available at phone width', async () => {
    Object.assign(navigator, {
      clipboard: {
        writeText: jest.fn().mockResolvedValue(undefined),
      },
    });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });

    render(
      <NotificationDetailsDrawer
        isOpen={true}
        notification={makeNotification()}
        onClose={() => {}}
      />,
    );

    expect(screen.getByRole('button', { name: 'Close drawer' })).toBeInTheDocument();
    expect(screen.getByTitle('TXHASH123')).toHaveTextContent('TXHASH123');
    fireEvent.click(screen.getByRole('button', { name: 'Copy transaction hash' }));

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('TXHASH123');
    expect(await screen.findByText('Tx Hash copied')).toBeInTheDocument();
  });
});
