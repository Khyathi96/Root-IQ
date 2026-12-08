/**
 * Validation & Human Review Display/Gate Utilities
 * Pure helpers shared across InvestigationResults, HumanReview, RCAReport, and self-tests.
 */

import { isNonEmptyJsonb, parseJsonbField } from './hypothesisUtils.js';
import { getEvidenceLabel } from './evidenceLabels.js';

/**
 * Maps real overall_validation_status DB values to UI badges:
 * - PASS / PASSED -> Passed (green)
 * - PASS_WITH_WARNINGS -> Passed with Warnings (amber)
 * - FAIL / FAILED -> Failed (red)
 * - Unmapped non-empty -> as-is (neutral grey)
 * - Missing row or fetch error -> Unavailable (neutral grey)
 */
export function mapValidationStatusBadge(rawStatus, hasRow = true, hasError = false) {
  if (hasError || !hasRow) {
    return {
      label: 'Unavailable',
      tone: 'neutral',
      badgeClass: 'bg-slate-100 text-slate-700 border border-slate-200',
      icon: 'info'
    };
  }
  const str = rawStatus !== null && rawStatus !== undefined ? String(rawStatus).trim() : '';
  const upper = str.toUpperCase();
  if (upper === 'PASS' || upper === 'PASSED') {
    return {
      label: 'Passed',
      tone: 'green',
      badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
      icon: 'check_circle'
    };
  }
  if (upper === 'PASS_WITH_WARNINGS') {
    return {
      label: 'Passed with Warnings',
      tone: 'amber',
      badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
      icon: 'warning'
    };
  }
  if (upper === 'REVIEW') {
    return {
      label: 'Review',
      tone: 'amber',
      badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
      icon: 'rate_review'
    };
  }
  if (upper === 'FAIL' || upper === 'FAILED') {
    return {
      label: 'Failed',
      tone: 'red',
      badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200',
      icon: 'error'
    };
  }
  return {
    label: str || 'Unavailable',
    tone: 'neutral',
    badgeClass: 'bg-slate-100 text-slate-700 border border-slate-200',
    icon: 'info'
  };
}

/**
 * Computes Human Review Accept gating from validation_errors row & error state.
 */
export function getValidationDecisionGate(validationDetails, validationError) {
  if (validationError || !validationDetails) {
    return {
      category: 'unavailable',
      badgeLabel: 'Unavailable',
      badgeClass: 'bg-slate-100 text-slate-700 border border-slate-200',
      badgeIcon: 'info',
      canSelectAccept: false,
      requiresWarningAck: false
    };
  }

  const raw = validationDetails.overall_validation_status;
  const trimmed = raw !== null && raw !== undefined ? String(raw).trim() : '';
  const upper = trimmed.toUpperCase();

  if (upper === 'PASS' || upper === 'PASSED') {
    return {
      category: 'passed',
      badgeLabel: 'Passed',
      badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
      badgeIcon: 'check_circle',
      canSelectAccept: true,
      requiresWarningAck: false
    };
  }

  if (upper === 'PASS_WITH_WARNINGS') {
    return {
      category: 'warnings',
      badgeLabel: 'Passed with Warnings',
      badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
      badgeIcon: 'warning',
      canSelectAccept: true,
      requiresWarningAck: true
    };
  }

  if (upper === 'REVIEW') {
    return {
      category: 'review',
      badgeLabel: 'Review',
      badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
      badgeIcon: 'rate_review',
      canSelectAccept: true,
      requiresWarningAck: false
    };
  }

  if (upper === 'FAIL' || upper === 'FAILED') {
    return {
      category: 'failed',
      badgeLabel: 'Failed',
      badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200',
      badgeIcon: 'error',
      canSelectAccept: false,
      requiresWarningAck: false
    };
  }

  return {
    category: 'unknown',
    badgeLabel: trimmed || 'Unavailable',
    badgeClass: 'bg-slate-100 text-slate-700 border border-slate-200',
    badgeIcon: 'info',
    canSelectAccept: false,
    requiresWarningAck: false
  };
}

/**
 * Pure submit handler guard run BEFORE submitReview().
 * Enforces all acceptance rules + comments-required rule.
 */
export function evaluateReviewSubmitGuard({
  decision,
  comments,
  validationDetails,
  validationError,
  reviewedFindingsAck
}) {
  const gate = getValidationDecisionGate(validationDetails, validationError);

  if (decision === 'accept') {
    if (!gate.canSelectAccept) {
      return { allowed: false, error: 'Accept is disabled: validation did not pass.' };
    }
    if (gate.requiresWarningAck && !reviewedFindingsAck) {
      return { allowed: false, error: 'Please tick "I reviewed the validation findings" before accepting.' };
    }
  }

  if (decision === 'reject' || decision === 'request_more') {
    if (!comments || String(comments).trim().length === 0) {
      return { allowed: false, error: 'Comments are required when rejecting or requesting more evidence.' };
    }
  }

  return { allowed: true, error: null };
}

/**
 * Detects invalid Evidence IDs from:
 * 1) validation_errors completeness_check.errors / evidence_validation.errors
 * 2) references missing from canonical_evidence Map (`evidenceIndex`)
 */
export function detectInvalidEvidenceIds(validationDetails, evidenceIndex) {
  const invalidSet = new Set();
  if (!validationDetails) return [];

  const completeness = parseJsonbField(validationDetails.completeness_check, null);
  const evidenceVal = parseJsonbField(validationDetails.evidence_validation, null);
  const contradictions = parseJsonbField(validationDetails.contradictions, null);
  const unsupported = parseJsonbField(validationDetails.unsupported_claims, null);

  const checkErrorItem = (err) => {
    if (!err || typeof err !== 'object') return;
    const isInvalidCode = String(err.error_code || '').toUpperCase().includes('INVALID_EVIDENCE');
    if (err.affected_evidence_id) {
      const id = String(err.affected_evidence_id).trim();
      if (id && (isInvalidCode || (evidenceIndex && !evidenceIndex.has(id)))) {
        invalidSet.add(id);
      }
    }
  };

  if (Array.isArray(completeness?.errors)) {
    completeness.errors.forEach(checkErrorItem);
  }
  if (Array.isArray(evidenceVal?.errors)) {
    evidenceVal.errors.forEach(checkErrorItem);
  }

  if (evidenceIndex && evidenceIndex instanceof Map) {
    const checkId = (id) => {
      if (!id) return;
      const trimmed = String(id).trim();
      if (trimmed && !evidenceIndex.has(trimmed)) {
        invalidSet.add(trimmed);
      }
    };
    if (Array.isArray(evidenceVal?.hypothesis_assessments)) {
      evidenceVal.hypothesis_assessments.forEach((h) => {
        if (Array.isArray(h?.supporting_evidence_ids)) h.supporting_evidence_ids.forEach(checkId);
        if (Array.isArray(h?.contradictory_evidence_ids)) h.contradictory_evidence_ids.forEach(checkId);
      });
    }
    if (Array.isArray(contradictions)) {
      contradictions.forEach((c) => {
        if (Array.isArray(c?.evidence_ids)) c.evidence_ids.forEach(checkId);
      });
    }
    if (Array.isArray(unsupported)) {
      unsupported.forEach((u) => {
        if (Array.isArray(u?.evidence_ids)) u.evidence_ids.forEach(checkId);
      });
    }
  }

  return Array.from(invalidSet);
}

/**
 * Formats Human Review display strings consistently for RCAReport screen and exports.
 */
export function formatReportReviewSummary(latestReview, latestReviewError, formatUtcFn) {
  const reviewDecision = latestReview?.decision;
  const chipText = latestReviewError
    ? 'Review status unavailable'
    : !latestReview
    ? 'Not yet reviewed'
    : reviewDecision === 'accept'
    ? 'Accepted'
    : reviewDecision === 'reject'
    ? 'Rejected'
    : reviewDecision === 'request_more'
    ? 'More evidence requested'
    : String(reviewDecision || 'Not yet reviewed');

  const chipClass = latestReviewError
    ? 'bg-rose-50 text-rose-800 border-rose-200'
    : reviewDecision === 'accept'
    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
    : reviewDecision === 'reject'
    ? 'bg-rose-50 text-rose-800 border-rose-200'
    : reviewDecision === 'request_more'
    ? 'bg-amber-50 text-amber-800 border-amber-200'
    : 'bg-slate-100 text-slate-700 border-slate-200';

  const createdAtDisplay = latestReview?.created_at
    ? (formatUtcFn ? formatUtcFn(latestReview.created_at) : String(latestReview.created_at))
    : '—';
  const commentsDisplay = latestReview?.comments && String(latestReview.comments).trim()
    ? String(latestReview.comments).trim()
    : 'None reported';

  return {
    chipText,
    chipClass,
    reviewerName: latestReview?.reviewer_name || '—',
    createdAtDisplay,
    commentsDisplay
  };
}

/**
 * Builds JSON, Markdown, and plain-text RCA report exports using the exact same
 * Validation and Human Review wording and data shown on RCAReport screen.
 */
export function buildRcaReportExports({
  incident,
  investigationOutput,
  hypotheses,
  recommendedActions,
  citedEvidenceRows,
  latestReview,
  latestReviewError,
  validationErrors,
  validationErrorsError,
  formatUtcFn
}) {
  const incidentId = incident?.incident_id || '—';
  const invId = investigationOutput?.investigation_id || null;
  const rank1 = investigationOutput && Array.isArray(hypotheses) && hypotheses.length > 0 ? hypotheses[0] : null;
  const primaryRootCauseText = rank1?.hypothesis || '—';

  const validationBadge = mapValidationStatusBadge(
    validationErrors?.overall_validation_status,
    Boolean(validationErrors),
    Boolean(validationErrorsError)
  );
  const validatedAtDisplay = validationErrors?.validated_at
    ? (formatUtcFn ? formatUtcFn(validationErrors.validated_at) : String(validationErrors.validated_at))
    : '—';
  const validationSummaryText = validationErrors
    ? (validationErrors.validation_summary && String(validationErrors.validation_summary).trim()
        ? String(validationErrors.validation_summary).trim()
        : 'None reported')
    : 'Validation record not available';

  const parsedContradictions = parseJsonbField(validationErrors?.contradictions, null);
  const contradictionsList = Array.isArray(parsedContradictions) ? parsedContradictions : [];
  const unexpectedContradictions = !Array.isArray(parsedContradictions) && isNonEmptyJsonb(parsedContradictions)
    ? parsedContradictions
    : null;

  const parsedMissingInfo = parseJsonbField(validationErrors?.missing_information, null);
  const missingInfoList = Array.isArray(parsedMissingInfo) ? parsedMissingInfo : [];
  const unexpectedMissingInfo = !Array.isArray(parsedMissingInfo) && isNonEmptyJsonb(parsedMissingInfo)
    ? parsedMissingInfo
    : null;

  const parsedUnsupported = parseJsonbField(validationErrors?.unsupported_claims, null);
  const unsupportedClaimsList = Array.isArray(parsedUnsupported) ? parsedUnsupported : [];
  const unexpectedUnsupported = !Array.isArray(parsedUnsupported) && isNonEmptyJsonb(parsedUnsupported)
    ? parsedUnsupported
    : null;

  const reviewSummary = formatReportReviewSummary(latestReview, latestReviewError, formatUtcFn);

  const formatContradictionLine = (item) => {
    if (!item || typeof item !== 'object') return String(item);
    const parts = [];
    if (item.rank != null) parts.push(`Hypothesis #${item.rank}`);
    if (item.assessment) parts.push(item.assessment);
    const evIds = Array.isArray(item.evidence_ids) && item.evidence_ids.length > 0
      ? `[${item.evidence_ids.join(', ')}]`
      : null;
    if (evIds) parts.push(`Evidence IDs: ${evIds}`);
    return parts.join(' — ') || JSON.stringify(item);
  };

  const formatUnsupportedLine = (item) => {
    if (typeof item === 'string') return item;
    if (!item || typeof item !== 'object') return String(item);
    return item.rank != null
      ? `Hypothesis #${item.rank}: ${item.claim || JSON.stringify(item)}`
      : (item.claim || JSON.stringify(item));
  };

  const json = JSON.stringify({
    incident: incident || null,
    investigation_output: investigationOutput || null,
    validation: validationErrorsError
      ? {
          status: 'Unavailable',
          error: validationErrorsError?.message || String(validationErrorsError),
          message: 'Validation record not available'
        }
      : !validationErrors
      ? {
          status: 'Unavailable',
          message: 'Validation record not available'
        }
      : {
          overall_validation_status: validationErrors.overall_validation_status || null,
          status_label: validationBadge.label,
          validation_summary: validationSummaryText,
          validated_at: validationErrors.validated_at || null,
          human_review_required: validationErrors.human_review_required ?? null,
          contradictions: unexpectedContradictions ?? contradictionsList,
          missing_information: unexpectedMissingInfo ?? missingInfoList,
          unsupported_claims: unexpectedUnsupported ?? unsupportedClaimsList
        },
    human_review: latestReviewError
      ? {
          status: 'Review status unavailable',
          error: latestReviewError?.message || String(latestReviewError)
        }
      : !latestReview
      ? {
          status: 'Not yet reviewed'
        }
      : {
          decision: reviewSummary.chipText,
          reviewer_name: reviewSummary.reviewerName,
          created_at: latestReview.created_at || null,
          comments: latestReview.comments || null
        },
    latest_review: latestReview || null,
    validation_errors: validationErrors || null,
    cited_evidence: citedEvidenceRows || []
  }, null, 2);

  const formatListOrFallback = (arr, unexpected, formatter) => {
    if (unexpected !== null) {
      return typeof unexpected === 'string' ? unexpected : JSON.stringify(unexpected);
    }
    if (arr.length === 0) return 'None reported';
    return '\n' + arr.map((item) => `  - ${formatter(item)}`).join('\n');
  };

  const validationSectionMd = validationErrorsError
    ? `Validation record not available (${validationErrorsError?.message || String(validationErrorsError)})`
    : !validationErrors
    ? 'Validation record not available'
    : [
        `- **Status:** ${validationBadge.label}`,
        `- **Validated At:** ${validatedAtDisplay}`,
        `- **Summary:** ${validationSummaryText}`,
        `- **Contradictions:** ${formatListOrFallback(contradictionsList, unexpectedContradictions, formatContradictionLine)}`,
        `- **Missing Information:** ${formatListOrFallback(missingInfoList, unexpectedMissingInfo, (m) => (typeof m === 'string' ? m : JSON.stringify(m)))}`,
        `- **Unsupported Claims:** ${formatListOrFallback(unsupportedClaimsList, unexpectedUnsupported, formatUnsupportedLine)}`
      ].join('\n');

  const humanReviewSectionMd = latestReviewError
    ? 'Review status unavailable'
    : !latestReview
    ? 'Not yet reviewed'
    : [
        `- **Decision:** ${reviewSummary.chipText}`,
        `- **Reviewer:** ${reviewSummary.reviewerName}`,
        `- **Reviewed At:** ${reviewSummary.createdAtDisplay}`,
        `- **Comments:** ${reviewSummary.commentsDisplay}`
      ].join('\n');

  const md = `# Root Cause Analysis: ${incidentId}
**Service:** ${incident?.affected_service || '—'}
**Investigation ID:** ${invId || '—'}
**Validation Status:** ${validationBadge.label}
**Review Status:** ${reviewSummary.chipText}
**Note:** No automated remediation is performed.

**Primary Root Cause:** ${primaryRootCauseText}

## Validation
${validationSectionMd}

## Human Review
${humanReviewSectionMd}

## Hypotheses
${Array.isArray(hypotheses) && hypotheses.length > 0 ? hypotheses.map(h => {
  const confText = typeof h.confidence === 'number' && !Number.isNaN(h.confidence) ? `${h.confidence}%` : '—';
  const plan = h.remediation_plan;
  const planParts = [];
  if (plan?.proposed_fix) planParts.push(`  - Proposed fix: ${plan.proposed_fix}`);
  if (typeof plan?.human_approval_required === 'boolean') {
    planParts.push(`  - Human approval required: ${plan.human_approval_required ? 'Yes' : 'No'}`);
  }
  if (Array.isArray(plan?.post_fix_verification) && plan.post_fix_verification.length > 0) {
    planParts.push(`  - Verification steps: ${plan.post_fix_verification.join('; ')}`);
  }
  if (Array.isArray(plan?.rollback_considerations) && plan.rollback_considerations.length > 0) {
    planParts.push(`  - Rollback considerations: ${plan.rollback_considerations.join('; ')}`);
  }
  return `### Rank #${h.rank}: ${h.hypothesis} (Confidence: ${confText})\n${h.rationale}${planParts.length > 0 ? `\n- **Remediation Plan (Human review only):**\n${planParts.join('\n')}` : ''}`;
}).join('\n\n') : 'No hypotheses available.'}

## Recommended Actions
${Array.isArray(recommendedActions) && recommendedActions.length > 0 ? recommendedActions.map(a => `- ${a.title}`).join('\n') : 'None'}

## Cited Evidence
${Array.isArray(citedEvidenceRows) && citedEvidenceRows.length > 0 ? citedEvidenceRows.map(e => `- **${e.evidence_id}** (${e.missing ? 'Evidence not found' : (getEvidenceLabel(e.source_type) || 'evidence')}): ${e.missing ? 'Evidence not found' : JSON.stringify(e.observation || {})}`).join('\n') : 'None'}
`;

  const formatTxtField = (arr, unexpected, formatter) => {
    if (unexpected !== null) return typeof unexpected === 'string' ? unexpected : JSON.stringify(unexpected);
    return arr.length > 0 ? arr.map(formatter).join('; ') : 'None reported';
  };

  const validationSectionTxt = validationErrorsError
    ? `Validation record not available (${validationErrorsError?.message || String(validationErrorsError)})`
    : !validationErrors
    ? 'Validation record not available'
    : [
        `Status: ${validationBadge.label}`,
        `Validated At: ${validatedAtDisplay}`,
        `Summary: ${validationSummaryText}`,
        `Contradictions: ${formatTxtField(contradictionsList, unexpectedContradictions, formatContradictionLine)}`,
        `Missing Information: ${formatTxtField(missingInfoList, unexpectedMissingInfo, (m) => (typeof m === 'string' ? m : JSON.stringify(m)))}`,
        `Unsupported Claims: ${formatTxtField(unsupportedClaimsList, unexpectedUnsupported, formatUnsupportedLine)}`
      ].join('\n');

  const humanReviewSectionTxt = latestReviewError
    ? 'Review status unavailable'
    : !latestReview
    ? 'Not yet reviewed'
    : [
        `Decision: ${reviewSummary.chipText}`,
        `Reviewer: ${reviewSummary.reviewerName}`,
        `Reviewed At: ${reviewSummary.createdAtDisplay}`,
        `Comments: ${reviewSummary.commentsDisplay}`
      ].join('\n');

  const txt = `ROOTIQ RCA REPORT - ${incidentId}\nService: ${incident?.affected_service || '—'}\nInvestigation ID: ${invId || '—'}\nValidation Status: ${validationBadge.label}\nReview Status: ${reviewSummary.chipText}\nNo automated remediation is performed.\n\nPrimary Root Cause:\n${primaryRootCauseText}\n\nValidation:\n${validationSectionTxt}\n\nHuman Review:\n${humanReviewSectionTxt}`;

  return { json, md, txt };
}
