/**
 * Hypothesis Utilities for RootIQ Phase 3
 * Pure functional helpers for parsing hypotheses, splitting inline citations,
 * indexing canonical evidence, and calculating evidence-to-hypothesis bidirectional links.
 */

/**
 * Safely parses a potentially stringified jsonb field.
 *
 * @param {any} value
 * @param {any} [fallback=null]
 * @returns {any}
 */
export function parseJsonbField(value, fallback = null) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        return JSON.parse(trimmed);
      } catch {
        return value;
      }
    }
    return value;
  }
  return value;
}

/**
 * Safely normalizes a jsonb array field:
 * - Array -> array of non-empty strings (objects serialized safely)
 * - Non-empty string -> JSON-parsed array if bracketed, otherwise single-item array [str]
 * - Any other non-array -> []
 *
 * @param {any} value
 * @returns {string[]}
 */
export function normalizeStringArray(value) {
  if (value === null || value === undefined) return [];
  const parsed = typeof value === 'string' && value.trim().startsWith('[')
    ? parseJsonbField(value, value)
    : value;

  if (Array.isArray(parsed)) {
    return parsed
      .filter((item) => item !== null && item !== undefined)
      .map((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item).trim()))
      .filter((str) => str.length > 0);
  }

  if (typeof parsed === 'string') {
    const trimmed = parsed.trim();
    return trimmed ? [trimmed] : [];
  }

  return [];
}

/**
 * Normalizes n8n/Postgres array error payloads:
 * Accepts a string (including Postgres `{...}` array format with comma-separated,
 * optionally double-quoted items) or an array, and returns string[].
 *
 * @param {any} errors
 * @returns {string[]}
 */
export function normalizeErrors(errors) {
  if (Array.isArray(errors)) {
    return errors
      .filter((item) => item !== null && item !== undefined)
      .map((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item).trim()))
      .filter((str) => str.length > 0);
  }

  if (typeof errors !== 'string') {
    return [];
  }

  let raw = errors.trim();
  if (!raw) return [];

  if (raw.startsWith('{') && raw.endsWith('}')) {
    raw = raw.slice(1, -1).trim();
  }
  if (!raw) return [];

  const items = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"' && raw[i - 1] !== '\\') {
      inQuotes = !inQuotes;
      current += ch;
    } else if (ch === ',' && !inQuotes) {
      items.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  items.push(current);

  return items
    .map((item) => {
      let trimmed = item.trim();
      if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
        trimmed = trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/""/g, '"').trim();
      }
      return trimmed;
    })
    .filter((str) => str.length > 0);
}

/**
 * Returns true if a jsonb value is meaningfully non-empty after decoding strings.
 * Empty values: null, undefined, whitespace-only string, [], {}.
 *
 * @param {any} value
 * @returns {boolean}
 */
export function isNonEmptyJsonb(value) {
  const parsed = parseJsonbField(value, null);
  if (parsed === null || parsed === undefined) return false;
  if (typeof parsed === 'string') return parsed.trim().length > 0;
  if (Array.isArray(parsed)) return parsed.length > 0;
  if (typeof parsed === 'object') return Object.keys(parsed).length > 0;
  return true;
}

/**
 * Normalizes a hypothesis confidence score to a finite number in [0, 100], or null if missing/invalid.
 * Preserves 0 as a valid numeric confidence.
 *
 * @param {any} value
 * @returns {number | null}
 */
export function normalizeConfidence(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return null;
  }
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(num)) return null;
  return Math.max(0, Math.min(100, num));
}

/**
 * Computes consistent confidence display metadata:
 * >= 70: High (green), 40-69: Medium (amber), < 40 (including 0): Low (red/rose), null: Missing (neutral).
 *
 * @param {any} value
 * @returns {{ hasValue: boolean, value: number | null, percentText: string, tier: string, level: 'high' | 'medium' | 'low' | 'missing', badgeClass: string, barClass: string, barWidth: number }}
 */
export function getConfidenceMeta(value) {
  const num = normalizeConfidence(value);
  if (num === null) {
    return {
      hasValue: false,
      value: null,
      percentText: '—',
      tier: 'Not provided',
      level: 'missing',
      badgeClass: 'bg-surface-container text-on-surface-variant border-surface-container-high/60',
      barClass: 'bg-outline-variant/40',
      barWidth: 0
    };
  }

  const displayNum = Number.isInteger(num) ? num : Number(num.toFixed(1));
  if (num >= 70) {
    return {
      hasValue: true,
      value: displayNum,
      percentText: `${displayNum}%`,
      tier: 'High',
      level: 'high',
      badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
      barClass: 'bg-emerald-500',
      barWidth: displayNum
    };
  }
  if (num >= 40) {
    return {
      hasValue: true,
      value: displayNum,
      percentText: `${displayNum}%`,
      tier: 'Medium',
      level: 'medium',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      barClass: 'bg-amber-500',
      barWidth: displayNum
    };
  }
  return {
    hasValue: true,
    value: displayNum,
    percentText: `${displayNum}%`,
    tier: 'Low',
    level: 'low',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    barClass: 'bg-rose-500',
    barWidth: displayNum
  };
}

/**
 * Safely normalizes remediation_plan jsonb object:
 * {
 *   proposed_fix: string | null,
 *   human_approval_required: boolean | null,
 *   post_fix_verification: string[],
 *   rollback_considerations: string[]
 * }
 * Returns null if value is missing or not a non-empty object.
 *
 * @param {any} value
 * @returns {{ proposed_fix: string | null, human_approval_required: boolean | null, post_fix_verification: string[], rollback_considerations: string[] } | null}
 */
export function normalizeRemediationPlan(value) {
  const parsed = parseJsonbField(value, null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }

  const proposedFix =
    typeof parsed.proposed_fix === 'string' && parsed.proposed_fix.trim()
      ? parsed.proposed_fix.trim()
      : null;

  const humanApprovalRequired =
    typeof parsed.human_approval_required === 'boolean'
      ? parsed.human_approval_required
      : null;

  const postFixVerification = normalizeStringArray(parsed.post_fix_verification);
  const rollbackConsiderations = normalizeStringArray(parsed.rollback_considerations);

  if (
    proposedFix === null &&
    humanApprovalRequired === null &&
    postFixVerification.length === 0 &&
    rollbackConsiderations.length === 0
  ) {
    return null;
  }

  return {
    proposed_fix: proposedFix,
    human_approval_required: humanApprovalRequired,
    post_fix_verification: postFixVerification,
    rollback_considerations: rollbackConsiderations
  };
}

/**
 * Parse and normalize hypotheses from an investigation_outputs row.
 * Returns { hypotheses: Array, error: string | null, rawType: string | null }
 * If row.hypotheses is not an array, returns error and rawType.
 *
 * @param {object} row - The investigation_outputs row from Supabase
 * @returns {{ hypotheses: Array<object>, error: string | null, rawType: string | null }}
 */
export function parseHypotheses(row) {
  if (!row) {
    return { hypotheses: [], error: null, rawType: null };
  }

  const raw = parseJsonbField(row.hypotheses, null);
  if (!raw) {
    return { hypotheses: [], error: null, rawType: typeof row.hypotheses };
  }

  if (!Array.isArray(raw)) {
    return {
      hypotheses: [],
      error: 'hypotheses is not an array',
      rawType: typeof raw
    };
  }

  const normalized = raw.map((item, idx) => {
    const safeItem = item && typeof item === 'object' ? item : {};
    const hypText = typeof safeItem.hypothesis === 'string' && safeItem.hypothesis.trim()
      ? safeItem.hypothesis.trim()
      : '—';
    const ratText = typeof safeItem.rationale === 'string' && safeItem.rationale.trim()
      ? safeItem.rationale.trim()
      : '—';

    return {
      rank: typeof safeItem.rank === 'number' && !Number.isNaN(safeItem.rank) ? safeItem.rank : idx + 1,
      hypothesis: hypText,
      rationale: ratText,
      confidence: normalizeConfidence(safeItem.confidence),
      remediation_plan: normalizeRemediationPlan(safeItem.remediation_plan),
      supporting_evidence_ids: normalizeStringArray(safeItem.supporting_evidence_ids),
      contradictory_evidence_ids: normalizeStringArray(safeItem.contradictory_evidence_ids),
      uncertainty_and_limitations: normalizeStringArray(safeItem.uncertainty_and_limitations)
    };
  });

  // Sort ascending by rank
  normalized.sort((a, b) => a.rank - b.rank);

  return {
    hypotheses: normalized,
    error: null,
    rawType: 'array'
  };
}

/**
 * Splits text into segments of text and evidence citations.
 * Recognizes citations like [EV-TEST-001-004] or IDs matching the evidenceIndex.
 *
 * @param {string} text
 * @param {Map<string, any>} [evidenceIndex] - Optional Map of known canonical evidence
 * @returns {Array<{ type: 'text' | 'evidence', value: string }>}
 */
export function splitCitations(text, evidenceIndex) {
  if (!text || typeof text !== 'string') {
    return [{ type: 'text', value: '' }];
  }

  const regex = /\[([^\[\]]+)\]/g;
  const segments = [];
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(text)) !== null) {
    const rawContent = match[1];
    const trimmed = rawContent.trim();

    // Check if bracket content starts with 'EV-' or matches an ID in the index
    const isEvidence =
      trimmed.startsWith('EV-') ||
      Boolean(evidenceIndex && evidenceIndex.has(trimmed));

    if (isEvidence) {
      if (match.index > lastIndex) {
        segments.push({
          type: 'text',
          value: text.slice(lastIndex, match.index)
        });
      }
      segments.push({
        type: 'evidence',
        value: trimmed
      });
      lastIndex = regex.lastIndex;
    }
  }

  if (lastIndex < text.length) {
    segments.push({
      type: 'text',
      value: text.slice(lastIndex)
    });
  }

  return segments.length > 0 ? segments : [{ type: 'text', value: text }];
}

/**
 * Builds a Map from trimmed evidence_id to canonical_evidence row.
 *
 * @param {Array<object>} evidenceRows
 * @returns {Map<string, object>}
 */
export function buildEvidenceIndex(evidenceRows) {
  const map = new Map();
  if (Array.isArray(evidenceRows)) {
    for (const row of evidenceRows) {
      if (row && row.evidence_id) {
        map.set(String(row.evidence_id).trim(), row);
      }
    }
  }
  return map;
}

/**
 * Computes bidirectional links for a given evidenceId against hypotheses.
 * Returns: { supports: [rank...], contradicts: [rank...], cited: [rank...] }
 *
 * @param {string} evidenceId
 * @param {Array<object>} hypotheses
 * @returns {{ supports: number[], contradicts: number[], cited: number[] }}
 */
export function getEvidenceLinks(evidenceId, hypotheses) {
  const result = {
    supports: [],
    contradicts: [],
    cited: []
  };

  if (!evidenceId || !Array.isArray(hypotheses)) {
    return result;
  }

  const targetId = String(evidenceId).trim();
  const escapedTarget = targetId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const citationRegex = new RegExp(`\\[${escapedTarget}\\]`, 'i');

  for (const h of hypotheses) {
    const rank = h.rank;
    let isLinked = false;

    // Check supporting
    if (h.supporting_evidence_ids && h.supporting_evidence_ids.includes(targetId)) {
      result.supports.push(rank);
      isLinked = true;
    }

    // Check contradictory
    if (h.contradictory_evidence_ids && h.contradictory_evidence_ids.includes(targetId)) {
      result.contradicts.push(rank);
      isLinked = true;
    }

    // Check inline citations in rationale or uncertainty_and_limitations
    const inRationale = h.rationale && citationRegex.test(h.rationale);
    const inUncertainty = Array.isArray(h.uncertainty_and_limitations) &&
      h.uncertainty_and_limitations.some(item => citationRegex.test(item));

    if ((inRationale || inUncertainty) && !isLinked) {
      result.cited.push(rank);
    }
  }

  return result;
}

/**
 * Returns raw validation status tone and styling classes.
 * Green only if lowercase value contains pass/valid/ok/approved and not fail/invalid.
 * Red/amber if contains fail/invalid/error/reject/warn.
 * Neutral by default.
 *
 * @param {string} value
 * @returns {{ tone: 'green' | 'red' | 'neutral', badgeClass: string }}
 */
export function statusTone(value) {
  if (!value || typeof value !== 'string') {
    return { tone: 'neutral', badgeClass: 'bg-surface-container-high text-on-surface-variant border border-outline-variant/30' };
  }

  const lower = value.toLowerCase();
  const isFail = ['fail', 'invalid', 'error', 'reject'].some(k => lower.includes(k));
  const isWarn = lower.includes('warn') && !isFail;
  const isPass = ['pass', 'valid', 'ok', 'approved'].some(k => lower.includes(k)) && !isFail && !isWarn;

  if (isPass) {
    return { tone: 'green', badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200' };
  }
  if (isWarn) {
    return { tone: 'red', badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200' };
  }
  if (isFail) {
    return { tone: 'red', badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200' };
  }
  return { tone: 'neutral', badgeClass: 'bg-surface-container-high text-on-surface-variant border border-outline-variant/30' };
}

/**
 * Validates investigation output row against incident and evidence rows.
 *
 * @param {object} row - investigation_outputs row
 * @param {object} incident - selected incident
 * @param {Array<object>} [evidenceRows] - canonical evidence rows
 * @returns {{ hardError: string | null, warnings: string[], isPass: boolean }}
 */
export function validateOutput(row, incident, evidenceRows = []) {
  const warnings = [];
  let hardError = null;

  if (!row) {
    return { hardError: 'No investigation output row provided', warnings: [], isPass: false };
  }

  // Hard error check: incident_id mismatch (support real incident.incident_id and test incident.id)
  const expectedIncidentId = incident ? (incident.incident_id ?? incident.id) : null;
  if (expectedIncidentId && row.incident_id && String(row.incident_id).trim() !== String(expectedIncidentId).trim()) {
    hardError = `Incident ID mismatch: investigation output for '${row.incident_id}' does not match selected incident '${expectedIncidentId}'`;
  }

  // Hypotheses array check
  if (!Array.isArray(row.hypotheses) || row.hypotheses.length === 0) {
    warnings.push('Hypotheses is not an array or is empty');
  } else {
    let missingFields = false;
    const ranksSeen = new Set();
    let hasDuplicateRank = false;

    row.hypotheses.forEach(h => {
      if (!h || typeof h.rank !== 'number' || typeof h.hypothesis !== 'string' || !h.hypothesis.trim()) {
        missingFields = true;
      }
      if (h && typeof h.rank === 'number') {
        if (ranksSeen.has(h.rank)) {
          hasDuplicateRank = true;
        } else {
          ranksSeen.add(h.rank);
        }
      }
    });

    if (missingFields) {
      warnings.push('One or more hypotheses missing required "hypothesis" or "rank" fields');
    }
    if (hasDuplicateRank) {
      warnings.push('Duplicate hypothesis ranks detected');
    }

    // Evidence ID existence check
    const knownIds = new Set(
      Array.isArray(evidenceRows)
        ? evidenceRows
            .filter(Boolean)
            .map(e => String(e.evidence_id ?? e.id ?? '').trim())
            .filter(Boolean)
        : []
    );

    if (knownIds.size > 0) {
      const missingEvidenceIds = new Set();
      row.hypotheses.forEach(h => {
        if (!h || typeof h !== 'object') return;
        const cited = [
          ...normalizeStringArray(h.supporting_evidence_ids),
          ...normalizeStringArray(h.contradictory_evidence_ids)
        ];
        cited.forEach(id => {
          if (id && !knownIds.has(id)) {
            missingEvidenceIds.add(id);
          }
        });
      });

      if (missingEvidenceIds.size > 0) {
        warnings.push(`Evidence ID(s) not found in canonical evidence for this incident: ${Array.from(missingEvidenceIds).join(', ')}`);
      }
    }
  }

  // Human review expectation check
  if (row.human_review_required === false) {
    warnings.push('Human review is expected for every investigation');
  }

  // Automated remediation check
  if (incident && incident.automated_remediation_allowed === true) {
    warnings.push('Automated remediation allowed is true for this incident');
  }

  return {
    hardError,
    warnings,
    isPass: !hardError && warnings.length === 0
  };
}

