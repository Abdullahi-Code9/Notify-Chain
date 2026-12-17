import { useCallback, useMemo, useState } from 'react';
import { copyTextToClipboard } from '../utils/clipboard';
import { formatRawPayload, sanitizePayload } from '../utils/payloadViewer';
import {
  parseJsonSafely,
  payloadLeafText,
  payloadNodeSummary,
  tokenizeFormattedJson,
} from '../utils/payloadSyntax';

export interface PayloadViewerProps {
  /** Raw event payload: JSON string, object, array or primitive. */
  value: unknown;
  /** Optional accessible label for the viewer region. */
  label?: string;
  /** Extra class names applied to the root element. */
  className?: string;
}

function TokenSpan({ kind, text }: { kind: string; text: string }) {
  return <span className={`payload-viewer__token payload-viewer__token--${kind}`}>{text}</span>;
}

function HighlightedJson({ formatted }: { formatted: string }) {
  const tokens = useMemo(() => tokenizeFormattedJson(formatted), [formatted]);

  return (
    <>
      {tokens.map((token, index) => (
        <TokenSpan key={index} kind={token.kind} text={token.text} />
      ))}
    </>
  );
}

interface PayloadTreeProps {
  label: string;
  value: unknown;
  depth: number;
}

function PayloadTree({ label, value, depth }: PayloadTreeProps) {
  const [expanded, setExpanded] = useState(depth === 0);

  const summary = payloadNodeSummary(value);

  if (summary === null) {
    const leafText = payloadLeafText(value);
    const leafTokens = tokenizeFormattedJson(leafText);

    return (
      <div className="payload-viewer__leaf">
        <span className="payload-viewer__token payload-viewer__token--key">{label}</span>
        <span className="payload-viewer__token payload-viewer__token--punctuation">: </span>
        {leafTokens.map((token, index) => (
          <TokenSpan key={index} kind={token.kind} text={token.text} />
        ))}
      </div>
    );
  }

  const isArray = Array.isArray(value);
  const entries: Array<[string, unknown]> = isArray
    ? (value as unknown[]).map((item, index) => [String(index), item])
    : Object.entries(value as Record<string, unknown>);
  const openMark = isArray ? '[' : '{';
  const closeMark = isArray ? ']' : '}';

  return (
    <div className="payload-viewer__node">
      <button
        type="button"
        className="payload-viewer__toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((previous) => !previous)}
      >
        <span className="payload-viewer__token payload-viewer__token--key">{label}</span>
        <span className="payload-viewer__token payload-viewer__token--punctuation">: </span>
        <span className="payload-viewer__summary">{summary}</span>
        <span className="payload-viewer__token payload-viewer__token--punctuation">
          {expanded ? '' : ` ${openMark}…${closeMark}`}
        </span>
      </button>

      {expanded && (
        <div className="payload-viewer__children">
          <span className="payload-viewer__token payload-viewer__token--punctuation">
            {openMark}
          </span>
          {entries.map(([childLabel, childValue]) => (
            <PayloadTree key={childLabel} label={childLabel} value={childValue} depth={depth + 1} />
          ))}
          <span className="payload-viewer__token payload-viewer__token--punctuation">
            {closeMark}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Structured payload viewer with syntax highlighting (#1282).
 *
 * Valid JSON renders as a pretty-printed, syntax-highlighted tree whose nested
 * objects and arrays expand and collapse on demand. Invalid or non-JSON
 * payloads fall back to a readable raw block, and the original payload stays
 * copyable in either mode.
 */
export function PayloadViewer({ value, label = 'payload', className = '' }: PayloadViewerProps) {
  const [isRawView, setIsRawView] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  const payload = useMemo(() => formatRawPayload(value), [value]);
  const sanitizedTree = useMemo(() => {
    if (!payload.isValidJson) {
      return null;
    }
    return sanitizePayload(parseJsonSafely(payload.formatted).parsed);
  }, [payload]);

  const originalText = useMemo(() => (typeof value === 'string' ? value : String(value)), [value]);

  const handleCopy = useCallback(async () => {
    try {
      const success = await copyTextToClipboard(originalText);
      setCopyStatus(success ? 'copied' : 'failed');
    } catch {
      setCopyStatus('failed');
    }

    window.setTimeout(() => setCopyStatus('idle'), 1800);
  }, [originalText]);

  return (
    <div
      className={`payload-viewer ${payload.isValidJson ? '' : 'payload-viewer--invalid'} ${className}`.trim()}
      aria-label={`Event payload viewer: ${label}`}
    >
      <div className="payload-viewer__toolbar">
        <div className="payload-viewer__views" role="group" aria-label="Payload view mode">
          <button
            type="button"
            className="payload-viewer__mode"
            aria-pressed={!isRawView}
            onClick={() => setIsRawView(false)}
          >
            Formatted view
          </button>
          <button
            type="button"
            className="payload-viewer__mode"
            aria-pressed={isRawView}
            onClick={() => setIsRawView(true)}
          >
            Raw view
          </button>
        </div>

        <button
          type="button"
          className="payload-viewer__copy"
          onClick={() => void handleCopy()}
          aria-label="Copy original payload"
        >
          {copyStatus === 'copied'
            ? 'Copied'
            : copyStatus === 'failed'
              ? 'Copy failed'
              : 'Copy payload'}
        </button>
      </div>

      {copyStatus !== 'idle' && (
        <p className="payload-viewer__status" role="status" aria-live="polite">
          {copyStatus === 'copied' ? 'Original payload copied' : 'Copying the payload failed'}
        </p>
      )}

      {!payload.isValidJson && (
        <p className="payload-viewer__fallback-note">
          Payload is not valid JSON — displayed as received.
        </p>
      )}

      {payload.hasRedactions && (
        <p className="payload-viewer__redaction-note">
          Sensitive configuration values were redacted.
        </p>
      )}

      {isRawView ? (
        <pre className="payload-viewer__raw" aria-label="Raw event payload">
          <HighlightedJson formatted={payload.formatted} />
        </pre>
      ) : sanitizedTree !== null ? (
        <div className="payload-viewer__tree" aria-label="Formatted event payload">
          <PayloadTree label={label} value={sanitizedTree} depth={0} />
        </div>
      ) : (
        <pre className="payload-viewer__fallback" aria-label="Unparsed event payload">
          {originalText}
        </pre>
      )}
    </div>
  );
}
