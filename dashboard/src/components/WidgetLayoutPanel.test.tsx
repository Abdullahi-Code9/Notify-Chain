import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { WidgetLayoutPanel } from './WidgetLayoutPanel';
import {
  DASHBOARD_LAYOUT_STORAGE_KEY,
  DEFAULT_DASHBOARD_WIDGET_ORDER,
  loadDashboardWidgetLayout,
  moveDashboardWidget,
  normalizeDashboardWidgetLayout,
  resetDashboardWidgetLayout,
  saveDashboardWidgetLayout,
  setDashboardWidgetVisibility,
  visibleDashboardWidgets,
  type DashboardWidgetLayout,
} from '../utils/dashboardWidgetLayout';

expect.extend(toHaveNoViolations);

const DEFAULT_LAYOUT: DashboardWidgetLayout = {
  order: [...DEFAULT_DASHBOARD_WIDGET_ORDER],
  hidden: [],
};

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  localStorage.clear();
});

describe('dashboard widget layout utilities (#1280)', () => {
  it('returns the default layout when nothing is persisted', () => {
    expect(loadDashboardWidgetLayout()).toEqual(DEFAULT_LAYOUT);
  });

  it('persists and reloads customized order and visibility', () => {
    const customized = setDashboardWidgetVisibility(
      moveDashboardWidget(DEFAULT_LAYOUT, 'delivery-heatmap', -1),
      'notification-summary',
      false,
    );

    saveDashboardWidgetLayout(customized);

    expect(loadDashboardWidgetLayout()).toEqual(customized);
    expect(visibleDashboardWidgets(customized)).not.toContain('notification-summary');
  });

  it('normalizes corrupt, unknown, duplicate and missing entries', () => {
    const normalized = normalizeDashboardWidgetLayout({
      order: ['contract-status', 'not-a-widget', 'contract-status', 'event-activity'],
      hidden: ['notification-summary', 'not-a-widget'],
    });

    // Stored relative order is preserved; unknown ids dropped; missing
    // widgets appended in default order.
    expect(normalized.order).toEqual([
      'contract-status',
      'event-activity',
      'indexing-health',
      'notification-health',
      'notification-summary',
      'delivery-heatmap',
    ]);
    expect(normalized.hidden).toEqual(['notification-summary']);
  });

  it('keeps hidden widgets in the stored order so they can be re-shown', () => {
    const hidden = setDashboardWidgetVisibility(DEFAULT_LAYOUT, 'event-activity', false);
    expect(hidden.order).toEqual(DEFAULT_LAYOUT.order);
    expect(hidden.hidden).toEqual(['event-activity']);

    const restored = setDashboardWidgetVisibility(hidden, 'event-activity', true);
    expect(restored.hidden).toEqual([]);
  });

  it('respects move boundaries and swaps adjacent widgets', () => {
    const movedUp = moveDashboardWidget(DEFAULT_LAYOUT, 'indexing-health', -1);
    expect(movedUp.order.slice(0, 2)).toEqual(['indexing-health', 'contract-status']);

    const boundary = moveDashboardWidget(DEFAULT_LAYOUT, 'contract-status', -1);
    expect(boundary).toEqual(DEFAULT_LAYOUT);

    const lastBoundary = moveDashboardWidget(DEFAULT_LAYOUT, 'delivery-heatmap', 1);
    expect(lastBoundary).toEqual(DEFAULT_LAYOUT);
  });

  it('restores the default layout and clears persisted preferences', () => {
    saveDashboardWidgetLayout(
      setDashboardWidgetVisibility(
        moveDashboardWidget(DEFAULT_LAYOUT, 'event-activity', -1),
        'contract-status',
        false,
      ),
    );

    expect(resetDashboardWidgetLayout()).toEqual(DEFAULT_LAYOUT);
    expect(localStorage.getItem(DASHBOARD_LAYOUT_STORAGE_KEY)).toBeNull();
    expect(loadDashboardWidgetLayout()).toEqual(DEFAULT_LAYOUT);
  });

  it('survives storage failures without throwing', () => {
    const original = window.localStorage.getItem;
    window.localStorage.getItem = () => {
      throw new Error('unavailable');
    };

    expect(loadDashboardWidgetLayout()).toEqual(DEFAULT_LAYOUT);
    expect(() =>
      saveDashboardWidgetLayout(
        setDashboardWidgetVisibility(DEFAULT_LAYOUT, 'contract-status', false),
      ),
    ).not.toThrow();

    window.localStorage.getItem = original;
  });
});

describe('WidgetLayoutPanel (#1280)', () => {
  function Harness({
    initial,
    onChange,
  }: {
    initial: DashboardWidgetLayout;
    onChange?: (layout: DashboardWidgetLayout) => void;
  }) {
    const [layout, setLayout] = useState(initial);

    return (
      <WidgetLayoutPanel
        layout={layout}
        onChange={(next) => {
          setLayout(next);
          onChange?.(next);
        }}
      />
    );
  }

  function renderPanel(layout: DashboardWidgetLayout = DEFAULT_LAYOUT) {
    const onChange = jest.fn();
    const view = render(<Harness initial={layout} onChange={onChange} />);
    return { ...view, onChange };
  }

  it('lists every widget with its visibility checkbox and move controls', async () => {
    const { container } = renderPanel();

    for (const widget of DEFAULT_DASHBOARD_WIDGET_ORDER) {
      expect(
        screen.getByRole('checkbox', {
          name: new RegExp(`show ${widget.replace(/-/g, ' ')} widget`, 'i'),
        }),
      ).toBeInTheDocument();
    }

    expect(screen.getByRole('button', { name: /move contract status widget up/i })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: /move delivery heatmap widget down/i }),
    ).toBeDisabled();

    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  it('hides and shows widgets through the checkboxes and persists the choice', () => {
    renderPanel();

    fireEvent.click(screen.getByRole('checkbox', { name: /show notification summary widget/i }));

    const persisted = loadDashboardWidgetLayout();
    expect(persisted.hidden).toEqual(['notification-summary']);
    expect(visibleDashboardWidgets(persisted)).not.toContain('notification-summary');

    fireEvent.click(screen.getByRole('checkbox', { name: /show notification summary widget/i }));
    expect(loadDashboardWidgetLayout().hidden).toEqual([]);
  });

  it('reorders widgets with the move buttons and persists the new order', () => {
    renderPanel();

    fireEvent.click(screen.getByRole('button', { name: /move event activity widget up/i }));

    const persisted = loadDashboardWidgetLayout();
    expect(persisted.order.indexOf('event-activity')).toBeLessThan(
      persisted.order.indexOf('notification-summary'),
    );
  });

  it('restores the default layout with the reset control', () => {
    const customized = setDashboardWidgetVisibility(
      moveDashboardWidget(DEFAULT_LAYOUT, 'event-activity', -1),
      'contract-status',
      false,
    );
    saveDashboardWidgetLayout(customized);

    const { onChange } = renderPanel(customized);

    fireEvent.click(screen.getByRole('button', { name: /restore default widget layout/i }));

    expect(onChange).toHaveBeenCalledWith(DEFAULT_LAYOUT);
    expect(localStorage.getItem(DASHBOARD_LAYOUT_STORAGE_KEY)).toBeNull();
    expect(loadDashboardWidgetLayout()).toEqual(DEFAULT_LAYOUT);
  });

  it('keeps preferences between sessions by loading them on remount', () => {
    saveDashboardWidgetLayout(
      setDashboardWidgetVisibility(DEFAULT_LAYOUT, 'indexing-health', false),
    );

    const { unmount } = renderPanel();
    unmount();

    renderPanel(loadDashboardWidgetLayout());

    expect(
      screen.getByRole('checkbox', { name: /show indexing health widget/i }),
    ).not.toBeChecked();
  });
});
