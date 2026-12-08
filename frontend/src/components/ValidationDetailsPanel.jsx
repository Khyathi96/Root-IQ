import React from 'react';
import { formatUtcDateTime } from '../pages/IncidentSelection';
import { isNonEmptyJsonb, parseJsonbField, statusTone } from '../services/hypothesisUtils';

function formatDisplayKey(key) {
  const str = String(key);
  if (!str.includes('_')) return str;
  return str
    .replace(/_/g, ' ')
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

/**
 * Recursively and defensively renders unknown jsonb shapes:
 * - Array -> clean bullet list or nested cards
 * - Object -> aligned key/value rows
 * - String / Number / Boolean -> formatted text / status pill
 * - Empty (null, undefined, "", [], {}) -> "—"
 */
export function DefensiveJsonbValue({ value, depth = 0, emptyText = '—' }) {
  const parsed = parseJsonbField(value, null);

  if (parsed === null || parsed === undefined) {
    return <span className="text-on-surface-variant">{emptyText}</span>;
  }

  if (typeof parsed === 'boolean') {
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${
          parsed
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200/70'
            : 'bg-rose-50 text-rose-700 border-rose-200/70'
        }`}
      >
        {parsed ? 'Yes' : 'No'}
      </span>
    );
  }

  if (typeof parsed === 'number') {
    return <span className="font-code-sm font-medium text-on-surface">{String(parsed)}</span>;
  }

  if (typeof parsed === 'string') {
    const trimmed = parsed.trim();
    if (!trimmed) return <span className="text-on-surface-variant">{emptyText}</span>;
    const upper = trimmed.toUpperCase();
    if (['PASS', 'PASSED', 'FAIL', 'FAILED', 'REVIEW', 'VALID', 'INVALID'].includes(upper)) {
      const { badgeClass } = statusTone(trimmed);
      return (
        <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold whitespace-nowrap ${badgeClass}`}>
          {trimmed}
        </span>
      );
    }
    return <span className="break-words whitespace-pre-wrap text-on-surface leading-relaxed">{trimmed}</span>;
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      return <span className="text-on-surface-variant">{emptyText}</span>;
    }
    const hasObjectItems = parsed.some((item) => item && typeof parseJsonbField(item, item) === 'object');
    if (hasObjectItems) {
      return (
        <div className="flex flex-col gap-2">
          {parsed.map((item, idx) => (
            <div
              key={idx}
              className="rounded-lg border border-surface-container-high/40 bg-surface-container-low/50 p-2.5"
            >
              <DefensiveJsonbValue value={item} depth={0} emptyText={emptyText} />
            </div>
          ))}
        </div>
      );
    }
    return (
      <ul className="flex flex-col gap-1.5 text-xs text-on-surface">
        {parsed.map((item, idx) => (
          <li key={idx} className="flex items-start gap-2 break-words leading-relaxed">
            <span className="w-1.5 h-1.5 rounded-full bg-primary/70 shrink-0 mt-1.5" />
            <div className="min-w-0 flex-1">
              <DefensiveJsonbValue value={item} depth={depth + 1} emptyText={emptyText} />
            </div>
          </li>
        ))}
      </ul>
    );
  }

  if (typeof parsed === 'object') {
    const entries = Object.entries(parsed);
    if (entries.length === 0) {
      return <span className="text-on-surface-variant">{emptyText}</span>;
    }
    return (
      <div
        className={
          depth === 0
            ? 'rounded-lg border border-surface-container-high/40 bg-surface-container-low/40 divide-y divide-surface-container-high/40 overflow-hidden'
            : 'flex flex-col divide-y divide-surface-container-high/30 pl-2.5 border-l-2 border-primary/20'
        }
      >
        {entries.map(([k, v]) => (
          <div
            key={k}
            className={`${depth === 0 ? 'px-3 py-2' : 'py-1.5'} grid grid-cols-1 sm:grid-cols-[minmax(140px,220px)_1fr] gap-1 sm:gap-3 items-start text-xs`}
          >
            <span
              className="font-label-sm text-xs font-medium text-on-surface-variant break-words"
              title={k}
            >
              {formatDisplayKey(k)}
            </span>
            <div className="min-w-0 break-words leading-relaxed">
              <DefensiveJsonbValue value={v} depth={depth + 1} emptyText={emptyText} />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return <span className="break-words text-on-surface">{String(parsed)}</span>;
}

/**
 * Error banner bound to investigation_outputs.errors (shown only if non-empty).
 */
export function InvestigationErrorsBanner({ errors }) {
  if (!isNonEmptyJsonb(errors)) {
    return null;
  }

  return (
    <div
      role="alert"
      className="bg-error-container/50 border border-error/40 rounded-xl p-space-md flex items-start gap-space-sm text-on-error-container shadow-xs"
    >
      <span className="material-symbols-outlined text-error text-[20px] shrink-0 mt-0.5">
        error
      </span>
      <div className="flex flex-col gap-1 min-w-0 flex-1">
        <span className="font-headline-sm text-sm font-semibold text-error">
          Investigation Reported Errors
        </span>
        <div className="text-xs leading-relaxed">
          <DefensiveJsonbValue value={errors} />
        </div>
      </div>
    </div>
  );
}

/**
 * Defensive Validation Details panel bound to Supabase `validation_errors` table.
 * Gracefully displays "—" when row or fields are missing.
 */
export function ValidationDetailsPanel({
  validationDetails = null,
  validationError = null,
  loading = false
}) {
  const status = validationDetails?.overall_validation_status || null;
  const validatedAt = validationDetails?.validated_at
    ? formatUtcDateTime(validationDetails.validated_at)
    : '—';

  const sections = [
    { key: 'validation_summary', label: 'Validation Summary', value: validationDetails?.validation_summary, tone: 'neutral' },
    { key: 'completeness_check', label: 'Completeness Check', value: validationDetails?.completeness_check, tone: 'neutral' },
    { key: 'evidence_validation', label: 'Evidence Validation', value: validationDetails?.evidence_validation, tone: 'neutral' },
    { key: 'unsupported_claims', label: 'Unsupported Claims', value: validationDetails?.unsupported_claims, tone: 'rose' },
    { key: 'contradictions', label: 'Contradictions', value: validationDetails?.contradictions, tone: 'amber' },
    { key: 'missing_information', label: 'Missing Information', value: validationDetails?.missing_information, tone: 'neutral' }
  ];

  const getSectionBoxClass = (tone, value) => {
    if (!isNonEmptyJsonb(value)) {
      return 'bg-surface-container-low/60 border-surface-container';
    }
    if (tone === 'rose') return 'bg-rose-50/70 border-rose-200';
    if (tone === 'amber') return 'bg-amber-50/70 border-amber-200';
    return 'bg-surface-container-low border-surface-container';
  };

  return (
    <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-xs flex flex-col gap-space-sm border border-surface-container-high/40">
      <div className="flex items-center justify-between flex-wrap gap-2 pb-space-xs border-b border-surface-container-high/40">
        <div className="flex items-center gap-2 min-w-0">
          <span className="material-symbols-outlined text-primary text-[18px] shrink-0">verified_user</span>
          <span className="font-headline-sm text-sm text-on-surface font-semibold">
            Validation Details (validation_errors)
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${statusTone(status).badgeClass}`}>
            {status || 'Unavailable'}
          </span>
          {typeof validationDetails?.human_review_required === 'boolean' && (
            <span className={`px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${
              validationDetails.human_review_required
                ? 'bg-amber-50 text-amber-700 border border-amber-200'
                : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
            }`}>
              Human review: {validationDetails.human_review_required ? 'Required' : 'Not required'}
            </span>
          )}
          <span className="font-code-sm text-[11px] text-on-surface-variant">
            Validated: <strong className="text-on-surface font-medium">{validatedAt}</strong>
          </span>
        </div>
      </div>

      {loading && (
        <div className="text-xs text-on-surface-variant py-1">Loading validation details...</div>
      )}

      {validationError && (
        <div className="p-2.5 rounded-lg bg-amber-50 text-amber-900 border border-amber-200 text-xs">
          {validationError?.message || String(validationError)}
          {validationError?.hint ? ` ${validationError.hint}` : ''}
        </div>
      )}

      {!loading && !validationDetails && (
        <div className="p-3 rounded-lg bg-surface-container-low border border-surface-container text-xs text-on-surface-variant">
          Validation record not available
        </div>
      )}

      {!loading && validationDetails && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-space-sm pt-1">
          {sections.map((section) => (
            <div
              key={section.key}
              className={`p-space-sm rounded-lg border text-xs flex flex-col gap-1 min-w-0 ${getSectionBoxClass(section.tone, section.value)}`}
            >
              <span className="font-label-sm text-[11px] uppercase tracking-wider font-semibold text-on-surface-variant">
                {section.label}
              </span>
              <div className="min-w-0">
                <DefensiveJsonbValue value={section.value} emptyText="None reported" />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
