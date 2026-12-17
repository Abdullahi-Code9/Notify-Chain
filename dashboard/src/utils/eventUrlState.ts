const EVENT_ID_PARAM = 'eventId';

export function parseSelectedEventId(search: string): string | null {
  const eventId = new URLSearchParams(search).get(EVENT_ID_PARAM);
  return eventId?.trim() || null;
}

/** Hash prefix for the dedicated event detail route (#1279). */
export const EVENT_DETAIL_HASH_PREFIX = 'event-detail';

/** Extracts the event id from an `#event-detail?eventId=…` hash (#1279). */
export function parseEventIdFromDetailHash(hash: string): string | null {
  const value = hash.replace(/^#/, '');

  if (!value.startsWith(`${EVENT_DETAIL_HASH_PREFIX}?`)) {
    return null;
  }

  const params = new URLSearchParams(value.split('?')[1] ?? '');
  return params.get(EVENT_ID_PARAM)?.trim() || null;
}

/** Builds the deep-linkable hash for a given event id (#1279). */
export function buildEventDetailHash(eventId: string): string {
  return `${EVENT_DETAIL_HASH_PREFIX}?${EVENT_ID_PARAM}=${encodeURIComponent(eventId)}`;
}
