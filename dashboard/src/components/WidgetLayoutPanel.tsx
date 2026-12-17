import { useCallback } from 'react';
import {
  DASHBOARD_WIDGET_LABELS,
  moveDashboardWidget,
  resetDashboardWidgetLayout,
  saveDashboardWidgetLayout,
  setDashboardWidgetVisibility,
  type DashboardWidgetId,
  type DashboardWidgetLayout,
} from '../utils/dashboardWidgetLayout';

export interface WidgetLayoutPanelProps {
  layout: DashboardWidgetLayout;
  /** Invoked with the updated layout after every visibility/order change. */
  onChange: (layout: DashboardWidgetLayout) => void;
}

/**
 * Widget layout customization panel (#1280).
 *
 * Lets operators show/hide each dashboard widget and reorder them with
 * accessible move controls. Every change is persisted immediately, and
 * "Restore default layout" resets both order and visibility.
 */
export function WidgetLayoutPanel({ layout, onChange }: WidgetLayoutPanelProps) {
  const commit = useCallback(
    (next: DashboardWidgetLayout) => {
      saveDashboardWidgetLayout(next);
      onChange(next);
    },
    [onChange],
  );

  const handleVisibility = useCallback(
    (widget: DashboardWidgetId, visible: boolean) => {
      commit(setDashboardWidgetVisibility(layout, widget, visible));
    },
    [commit, layout],
  );

  const handleMove = useCallback(
    (widget: DashboardWidgetId, direction: -1 | 1) => {
      commit(moveDashboardWidget(layout, widget, direction));
    },
    [commit, layout],
  );

  const handleReset = useCallback(() => {
    const next = resetDashboardWidgetLayout();
    onChange(next);
  }, [onChange]);

  return (
    <section className="widget-layout" aria-label="Dashboard widget layout">
      <div className="widget-layout__header">
        <h2 className="widget-layout__title">Customize Dashboard Widgets</h2>
        <button
          type="button"
          className="widget-layout__reset"
          onClick={handleReset}
          aria-label="Restore default widget layout"
        >
          Restore default layout
        </button>
      </div>

      <ul className="widget-layout__list" role="list">
        {layout.order.map((widget, index) => {
          const label = DASHBOARD_WIDGET_LABELS[widget];
          const isVisible = !layout.hidden.includes(widget);

          return (
            <li
              key={widget}
              className="widget-layout__item"
              data-widget-id={widget}
              aria-label={label}
            >
              <label className="widget-layout__visibility">
                <input
                  type="checkbox"
                  checked={isVisible}
                  onChange={(event) => handleVisibility(widget, event.target.checked)}
                  aria-label={`Show ${label} widget`}
                />
                <span>{label}</span>
              </label>

              <div
                className="widget-layout__move-group"
                role="group"
                aria-label={`Reorder ${label}`}
              >
                <button
                  type="button"
                  className="widget-layout__move"
                  onClick={() => handleMove(widget, -1)}
                  disabled={index === 0}
                  aria-label={`Move ${label} widget up`}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="widget-layout__move"
                  onClick={() => handleMove(widget, 1)}
                  disabled={index === layout.order.length - 1}
                  aria-label={`Move ${label} widget down`}
                >
                  ↓
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
