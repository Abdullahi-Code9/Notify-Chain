/**
 * Dashboard widget layout persistence (#1280).
 *
 * Operators can reorder and show/hide the analytic widgets rendered around the
 * event explorer table. Preferences persist in localStorage between sessions
 * and a single action restores the default layout.
 */

export type DashboardWidgetId =
  | 'contract-status'
  | 'indexing-health'
  | 'notification-health'
  | 'notification-summary'
  | 'event-activity'
  | 'delivery-heatmap';

export interface DashboardWidgetLayout {
  /** Rendering order of every known widget, hidden ones included. */
  order: DashboardWidgetId[];
  /** Widgets the operator chose to hide. */
  hidden: DashboardWidgetId[];
}

export const DASHBOARD_WIDGET_LABELS: Record<DashboardWidgetId, string> = {
  'contract-status': 'Contract Status',
  'indexing-health': 'Indexing Health',
  'notification-health': 'Notification Health',
  'notification-summary': 'Notification Summary',
  'event-activity': 'Event Activity',
  'delivery-heatmap': 'Delivery Heatmap',
};

export const DEFAULT_DASHBOARD_WIDGET_ORDER: DashboardWidgetId[] = [
  'contract-status',
  'indexing-health',
  'notification-health',
  'notification-summary',
  'event-activity',
  'delivery-heatmap',
];

export const DASHBOARD_LAYOUT_STORAGE_KEY = 'notifychain:dashboard-widget-layout';

export const DEFAULT_DASHBOARD_WIDGET_LAYOUT: DashboardWidgetLayout = {
  order: [...DEFAULT_DASHBOARD_WIDGET_ORDER],
  hidden: [],
};

function isWidgetId(value: unknown): value is DashboardWidgetId {
  return (
    typeof value === 'string' && DEFAULT_DASHBOARD_WIDGET_ORDER.includes(value as DashboardWidgetId)
  );
}

/**
 * Normalizes a persisted/stored layout so it always describes every widget
 * exactly once: unknown ids are dropped, duplicates removed, and missing
 * widgets appended in default order.
 */
export function normalizeDashboardWidgetLayout(input: unknown): DashboardWidgetLayout {
  const source = (input ?? {}) as { order?: unknown; hidden?: unknown };
  const rawOrder = Array.isArray(source.order) ? source.order : [];
  const rawHidden = Array.isArray(source.hidden) ? source.hidden : [];

  const order: DashboardWidgetId[] = [];
  for (const candidate of rawOrder) {
    if (isWidgetId(candidate) && !order.includes(candidate)) {
      order.push(candidate);
    }
  }
  for (const widget of DEFAULT_DASHBOARD_WIDGET_ORDER) {
    if (!order.includes(widget)) {
      order.push(widget);
    }
  }

  const hiddenSet = new Set<DashboardWidgetId>();
  for (const candidate of rawHidden) {
    if (isWidgetId(candidate) && order.includes(candidate)) {
      hiddenSet.add(candidate);
    }
  }

  return { order, hidden: Array.from(hiddenSet) };
}

export function loadDashboardWidgetLayout(): DashboardWidgetLayout {
  try {
    const raw = localStorage.getItem(DASHBOARD_LAYOUT_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_DASHBOARD_WIDGET_LAYOUT };
    }
    return normalizeDashboardWidgetLayout(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_DASHBOARD_WIDGET_LAYOUT };
  }
}

export function saveDashboardWidgetLayout(layout: DashboardWidgetLayout): void {
  try {
    localStorage.setItem(
      DASHBOARD_LAYOUT_STORAGE_KEY,
      JSON.stringify(normalizeDashboardWidgetLayout(layout)),
    );
  } catch {
    // localStorage may be unavailable; customization simply stays session-only.
  }
}

/** Clears persisted preferences and returns the default layout (#1280). */
export function resetDashboardWidgetLayout(): DashboardWidgetLayout {
  try {
    localStorage.removeItem(DASHBOARD_LAYOUT_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
  return { ...DEFAULT_DASHBOARD_WIDGET_LAYOUT };
}

/** Returns the widget ids that should render, in display order. */
export function visibleDashboardWidgets(layout: DashboardWidgetLayout): DashboardWidgetId[] {
  return layout.order.filter((widget) => !layout.hidden.includes(widget));
}

/** Pure ordering helper: moves a widget one slot up (-1) or down (+1). */
export function moveDashboardWidget(
  layout: DashboardWidgetLayout,
  widget: DashboardWidgetId,
  direction: -1 | 1,
): DashboardWidgetLayout {
  const index = layout.order.indexOf(widget);
  const target = index + direction;

  if (index === -1 || target < 0 || target >= layout.order.length) {
    return layout;
  }

  const order = [...layout.order];
  const [moved] = order.splice(index, 1);
  order.splice(target, 0, moved);

  return { order, hidden: [...layout.hidden] };
}

/** Pure visibility helper: shows or hides a single widget. */
export function setDashboardWidgetVisibility(
  layout: DashboardWidgetLayout,
  widget: DashboardWidgetId,
  visible: boolean,
): DashboardWidgetLayout {
  const hidden = new Set(layout.hidden);

  if (visible) {
    hidden.delete(widget);
  } else {
    hidden.add(widget);
  }

  return { order: [...layout.order], hidden: Array.from(hidden) };
}
