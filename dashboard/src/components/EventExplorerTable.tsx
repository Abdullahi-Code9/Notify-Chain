import { useState, useCallback, memo, useEffect, useMemo, useRef, type UIEvent } from 'react';
import type { BlockchainEvent } from '../types/event';
import { EventExplorerCard } from './EventExplorerCard';

const STORAGE_KEY = 'notify-chain-event-table-widths';

export const DEFAULT_COLUMN_WIDTHS = [220, 160, 110, 180, 100, 160] as const;

export const MIN_COLUMN_WIDTH = 80;

/** Fixed row height used by the virtualized event window. */
export const ROW_HEIGHT = 88;

/** Extra rows rendered above and below the visible viewport. */
const OVERSCAN = 8;

/** Viewport height assumed before the real DOM measurement lands. */
const FALLBACK_VIEWPORT_HEIGHT = 600;

const COLUMN_LABELS = ['Contract', 'Event', 'Kind', 'Received', 'Ledger', 'Transaction'] as const;

interface EventExplorerTableProps {
  events: BlockchainEvent[];
  onSelectEvent?: (event: BlockchainEvent) => void;
  contractStatuses?: unknown[];
  onContractClick?: (contractAddress: string) => void;
  /** Opens the dedicated detail route for an event row (#1279). */
  onOpenDetail?: (event: BlockchainEvent) => void;
}

export function loadColumnWidths(): number[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);

    if (!raw) {
      return [...DEFAULT_COLUMN_WIDTHS];
    }

    const parsed = JSON.parse(raw) as unknown;

    if (!Array.isArray(parsed) || parsed.length !== DEFAULT_COLUMN_WIDTHS.length) {
      return [...DEFAULT_COLUMN_WIDTHS];
    }

    return parsed.map((value, index) => {
      const n = Number(value);

      if (!Number.isFinite(n) || n < MIN_COLUMN_WIDTH) {
        return DEFAULT_COLUMN_WIDTHS[index];
      }

      return n;
    });
  } catch {
    return [...DEFAULT_COLUMN_WIDTHS];
  }
}

export function persistColumnWidths(widths: number[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(widths));
  } catch {
    // Ignore storage errors.
  }
}

export function widthsToGridTemplate(widths: number[]) {
  return widths.map((width) => `${width}px`).join(' ');
}

async function syncCopyText(text: string) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text);
  }

  const fallback = document.createElement('textarea');

  fallback.value = text;
  fallback.setAttribute('readonly', '');
  fallback.style.position = 'absolute';
  fallback.style.left = '-9999px';

  document.body.appendChild(fallback);
  fallback.select();

  const successful = document.execCommand('copy');

  document.body.removeChild(fallback);

  if (!successful) {
    throw new Error('Clipboard copy failed.');
  }
}

export const EventExplorerTable = memo(function EventExplorerTable({
  events,
  onSelectEvent,
  onContractClick,
  onOpenDetail,
}: EventExplorerTableProps) {
  const [columnWidths, setColumnWidths] = useState<number[]>(loadColumnWidths);

  const [copiedAddress, setCopiedAddress] = useState<string | null>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(FALLBACK_VIEWPORT_HEIGHT);

  const dragRef = useRef<{
    index: number;
    startX: number;
    startWidth: number;
  } | null>(null);

  const bodyRef = useRef<HTMLDivElement | null>(null);

  // Measure the scrollable body once it mounts so the virtualized window is
  // sized from the real viewport instead of the fallback estimate.
  const setBodyRef = useCallback((node: HTMLDivElement | null) => {
    bodyRef.current = node;

    if (node) {
      setViewportHeight(node.clientHeight || FALLBACK_VIEWPORT_HEIGHT);
    }
  }, []);

  const handleScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    setScrollTop(event.currentTarget.scrollTop);
  }, []);

  const startResize = useCallback(
    (index: number, clientX: number) => {
      dragRef.current = {
        index,
        startX: clientX,
        startWidth: columnWidths[index],
      };

      document.body.classList.add('event-explorer--resizing');
    },
    [columnWidths],
  );

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      if (!dragRef.current) {
        return;
      }

      const { index, startX, startWidth } = dragRef.current;
      const difference = event.clientX - startX;

      const newWidth = Math.max(MIN_COLUMN_WIDTH, startWidth + difference);

      setColumnWidths((current) => {
        const updated = [...current];
        updated[index] = newWidth;
        return updated;
      });
    };

    const handleMouseUp = () => {
      if (!dragRef.current) {
        return;
      }

      dragRef.current = null;
      document.body.classList.remove('event-explorer--resizing');

      setColumnWidths((current) => {
        persistColumnWidths(current);
        return current;
      });
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      document.body.classList.remove('event-explorer--resizing');
    };
  }, []);

  // Reset the scroll window whenever the dataset identity changes.
  useEffect(() => {
    setScrollTop(0);

    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [events]);

  const handleCopyContract = useCallback(async (address: string) => {
    try {
      await syncCopyText(address);

      setCopiedAddress(address);

      window.setTimeout(() => {
        setCopiedAddress(null);
      }, 1800);
    } catch {
      setCopiedAddress(null);
    }
  }, []);

  const isCopied = useMemo(() => (address: string) => copiedAddress === address, [copiedAddress]);

  const handleSelectEvent = useCallback(
    (event: BlockchainEvent) => {
      onSelectEvent?.(event);
    },
    [onSelectEvent],
  );

  const gridTemplate = widthsToGridTemplate(columnWidths);

  // Virtualization window: render only the rows that overlap the viewport
  // (plus overscan) while a spacer reserves the full dataset height.
  const visibleCount = Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN * 2;
  const maxScrollTop = Math.max(0, events.length * ROW_HEIGHT - viewportHeight);
  const clampedScrollTop = Math.min(scrollTop, maxScrollTop);
  const startIndex = Math.max(0, Math.floor(clampedScrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(events.length, startIndex + visibleCount + OVERSCAN);

  const visibleEvents = events.slice(startIndex, endIndex);

  return (
    <section className="event-explorer__table-wrapper">
      <div
        className="event-explorer__table-header"
        role="rowgroup"
        style={{ gridTemplateColumns: gridTemplate }}
      >
        {COLUMN_LABELS.map((label, index) => (
          <div key={label} className="event-explorer__column-header" role="columnheader">
            <span>{label}</span>

            {index < COLUMN_LABELS.length - 1 && (
              <button
                type="button"
                className="event-explorer__resize-handle"
                aria-label={`Resize ${label} column`}
                onMouseDown={(event) => {
                  event.preventDefault();
                  startResize(index, event.clientX);
                }}
              />
            )}
          </div>
        ))}
      </div>

      <div
        ref={setBodyRef}
        className="event-explorer__table-body"
        role="rowgroup"
        onScroll={handleScroll}
        style={{
          ['--event-explorer-columns' as string]: gridTemplate,
        }}
      >
        <div
          className="event-explorer__table-spacer"
          style={{ height: `${events.length * ROW_HEIGHT}px` }}
        >
          <div
            className="event-explorer__table-window"
            style={{ transform: `translateY(${startIndex * ROW_HEIGHT}px)` }}
          >
            {visibleEvents.map((event) => (
              <EventExplorerCard
                key={event.eventId}
                event={event}
                onCopyContract={handleCopyContract}
                isCopied={isCopied(event.contractAddress)}
                onSelect={handleSelectEvent}
                onContractClick={onContractClick}
                onOpenDetail={onOpenDetail}
              />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
});
