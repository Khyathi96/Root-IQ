/**
 * Self-Test Suite for Validation Results + Human Review + RCA Report Flow
 * In-memory fixture verification (never writes to Supabase).
 */

import {
  parseJsonbField,
  isNonEmptyJsonb,
  buildEvidenceIndex,
  statusTone
} from '../services/hypothesisUtils.js';
import { mapInvestigationQueryError } from '../services/investigationService.js';
import {
  mapValidationStatusBadge,
  getValidationDecisionGate,
  evaluateReviewSubmitGuard,
  detectInvalidEvidenceIds,
  formatReportReviewSummary,
  buildRcaReportExports
} from '../services/validationDisplayUtils.js';

export async function runValidationFlowSelfTest() {
  const results = [];

  const runTest = (name, fn) => {
    try {
      const passed = Boolean(fn());
      results.push({ name, passed, detail: passed ? 'OK' : 'Assertion failed' });
    } catch (err) {
      results.push({ name, passed: false, detail: err?.message || String(err) });
    }
  };

  const evidenceIndex = buildEvidenceIndex([
    { evidence_id: 'EV-INC-TEST-001-004', source_type: 'deployment', service: 'payment-service', observation: { release: '2.4.0' } },
    { evidence_id: 'EV-INC-TEST-001-013', source_type: 'log', service: 'payment-db', observation: { scan: 'full_table_scan' } }
  ]);

  const baseIncident = {
    incident_id: 'INC-TEST-001',
    affected_service: 'payment-service',
    environment: 'prod'
  };

  const baseInvestigation = {
    investigation_id: '11111111-2222-3333-4444-555555555555',
    incident_id: 'INC-TEST-001',
    validation_status: 'PASS',
    human_review_required: false
  };

  const baseHypotheses = [
    {
      rank: 1,
      hypothesis: 'Release 2.4.0 omitted selective account_id query predicate',
      rationale: 'Observed full table scan [EV-INC-TEST-001-013] after deploy [EV-INC-TEST-001-004].',
      confidence: 90,
      remediation_plan: {
        proposed_fix: 'Restore selective account_id predicate on payments query',
        post_fix_verification: ['Verify query plan uses idx_payments_account_id'],
        human_approval_required: true,
        rollback_considerations: ['Revert release 2.4.0 to 2.3.9 if latency spikes']
      },
      supporting_evidence_ids: ['EV-INC-TEST-001-004', 'EV-INC-TEST-001-013'],
      contradictory_evidence_ids: [],
      uncertainty_and_limitations: []
    }
  ];

  const passFixture = {
    validation_id: 'val-1',
    investigation_id: baseInvestigation.investigation_id,
    incident_id: 'INC-TEST-001',
    overall_validation_status: 'PASS',
    validation_summary: 'All completeness and evidence grounding checks passed.',
    human_review_required: false,
    validated_at: '2026-11-19T02:00:00Z',
    completeness_check: { status: 'PASS', errors: [] },
    evidence_validation: {
      status: 'PASS',
      overall_assessment: 'SUPPORTED',
      errors: [],
      hypothesis_assessments: [
        {
          rank: 1,
          assessment: 'SUPPORTED',
          hypothesis: 'Release 2.4.0 omitted selective account_id query predicate',
          explanation: 'Matches [EV-INC-TEST-001-004] and [EV-INC-TEST-001-013].',
          unsupported_claims: [],
          supporting_evidence_ids: ['EV-INC-TEST-001-004', 'EV-INC-TEST-001-013'],
          contradictory_evidence_ids: []
        }
      ]
    },
    unsupported_claims: [],
    contradictions: [],
    missing_information: []
  };

  const warningsFixture = {
    ...passFixture,
    overall_validation_status: 'PASS_WITH_WARNINGS',
    validation_summary: 'Passed with unsupported claim and missing thread dump.',
    human_review_required: true,
    unsupported_claims: [
      { rank: 1, claim: 'CPU throttling occurred on replica', why_it_matters: 'No CPU metric attached.' }
    ],
    contradictions: [
      { rank: 2, assessment: 'CONTRADICTED', evidence_ids: ['EV-INC-TEST-001-013'] }
    ],
    missing_information: ['Missing DB connection pool saturation metrics for 01:55-02:05 UTC']
  };

  const failFixture = {
    ...passFixture,
    overall_validation_status: 'FAIL',
    validation_summary: 'Invalid evidence reference EV-999 and missing rationale.',
    human_review_required: true,
    completeness_check: {
      status: 'FAIL',
      errors: [
        {
          error_code: 'MISSING_RATIONALE',
          category: 'RCA Completeness',
          severity: 'MEDIUM',
          message: 'Hypothesis 2 does not contain a rationale.',
          affected_hypothesis_rank: 2,
          affected_evidence_id: null,
          recommendation: 'Provide a clear rationale explaining the proposed cause.'
        }
      ]
    },
    evidence_validation: {
      status: 'FAIL',
      overall_assessment: 'UNSUPPORTED',
      errors: [
        {
          error_code: 'INVALID_EVIDENCE_ID',
          category: 'Evidence Reference',
          severity: 'HIGH',
          message: 'Evidence ID EV-999 does not exist in canonical_evidence.',
          affected_hypothesis_rank: 1,
          affected_evidence_id: 'EV-999',
          recommendation: 'Verify the Evidence ID against the canonical evidence records.'
        }
      ],
      hypothesis_assessments: [
        {
          rank: 1,
          assessment: 'CONTRADICTED',
          supporting_evidence_ids: ['EV-INC-TEST-001-004'],
          contradictory_evidence_ids: ['EV-MISSING-404'],
          unsupported_claims: ['Unverified rollback claim']
        }
      ]
    },
    unsupported_claims: [{ rank: 1, claim: 'Unverified rollback claim' }],
    contradictions: [{ rank: 1, assessment: 'CONTRADICTED', evidence_ids: ['EV-MISSING-404'] }],
    missing_information: ['Missing trace span for gateway timeout']
  };

  // Scenario 1: All passed -> "Passed" badge + Accept allowed
  runTest('Scenario 1: PASS maps to green "Passed" badge and allows Accept', () => {
    const badge = mapValidationStatusBadge(passFixture.overall_validation_status, true, false);
    const gate = getValidationDecisionGate(passFixture, null);
    const guard = evaluateReviewSubmitGuard({
      decision: 'accept',
      comments: '',
      validationDetails: passFixture,
      validationError: null,
      reviewedFindingsAck: false
    });
    return badge.label === 'Passed' && badge.tone === 'green' && gate.canSelectAccept && !gate.requiresWarningAck && guard.allowed;
  });

  // Scenario 2 & Warnings gate: PASS_WITH_WARNINGS -> "Passed with Warnings" + requires tick before Accept
  runTest('Scenario 2: PASS_WITH_WARNINGS maps to amber badge and requires ack checkbox before Accept', () => {
    const badge = mapValidationStatusBadge(warningsFixture.overall_validation_status, true, false);
    const blockedNoAck = evaluateReviewSubmitGuard({
      decision: 'accept',
      comments: '',
      validationDetails: warningsFixture,
      validationError: null,
      reviewedFindingsAck: false
    });
    const allowedWithAck = evaluateReviewSubmitGuard({
      decision: 'accept',
      comments: '',
      validationDetails: warningsFixture,
      validationError: null,
      reviewedFindingsAck: true
    });
    const allowedReject = evaluateReviewSubmitGuard({
      decision: 'reject',
      comments: 'Needs follow-up',
      validationDetails: warningsFixture,
      validationError: null,
      reviewedFindingsAck: false
    });
    return (
      badge.label === 'Passed with Warnings' &&
      badge.tone === 'amber' &&
      !blockedNoAck.allowed &&
      blockedNoAck.error.includes('I reviewed the validation findings') &&
      allowedWithAck.allowed &&
      allowedReject.allowed
    );
  });

  // Scenario 2b: REVIEW -> "Review" amber badge + Accept allowed
  runTest('Scenario 2b: REVIEW maps to amber "Review" badge and allows Accept', () => {
    const reviewFixture = { ...passFixture, overall_validation_status: 'REVIEW', human_review_required: true };
    const badge = mapValidationStatusBadge(reviewFixture.overall_validation_status, true, false);
    const gate = getValidationDecisionGate(reviewFixture, null);
    const guard = evaluateReviewSubmitGuard({
      decision: 'accept',
      comments: '',
      validationDetails: reviewFixture,
      validationError: null,
      reviewedFindingsAck: false
    });
    return (
      badge.label === 'Review' &&
      badge.tone === 'amber' &&
      gate.canSelectAccept &&
      !gate.requiresWarningAck &&
      guard.allowed
    );
  });

  // Scenario 3, 5, 6: Unsupported claims, Contradictions, Missing information parsed & rendered accurately
  runTest('Scenarios 3, 5, 6: unsupported_claims, contradictions, missing_information parsed cleanly', () => {
    const unsup = parseJsonbField(warningsFixture.unsupported_claims, []);
    const contr = parseJsonbField(warningsFixture.contradictions, []);
    const miss = parseJsonbField(warningsFixture.missing_information, []);
    return (
      Array.isArray(unsup) && unsup.length === 1 && unsup[0].claim.includes('CPU throttling') &&
      Array.isArray(contr) && contr.length === 1 && contr[0].evidence_ids[0] === 'EV-INC-TEST-001-013' &&
      Array.isArray(miss) && miss.length === 1 && miss[0].includes('connection pool')
    );
  });

  // Scenario 4: Invalid Evidence IDs detected & missing evidence row marked
  runTest('Scenario 4: detectInvalidEvidenceIds flags EV-999 & EV-MISSING-404, keeps valid IDs clean', () => {
    const invalidFail = detectInvalidEvidenceIds(failFixture, evidenceIndex);
    const invalidPass = detectInvalidEvidenceIds(passFixture, evidenceIndex);
    const exports = buildRcaReportExports({
      incident: baseIncident,
      investigationOutput: baseInvestigation,
      hypotheses: baseHypotheses,
      recommendedActions: [{ title: 'Check query plan' }],
      citedEvidenceRows: [{ evidence_id: 'EV-999', missing: true }],
      latestReview: null,
      latestReviewError: null,
      validationErrors: failFixture,
      validationErrorsError: null
    });
    return (
      invalidFail.includes('EV-999') &&
      invalidFail.includes('EV-MISSING-404') &&
      !invalidFail.includes('EV-INC-TEST-001-004') &&
      invalidPass.length === 0 &&
      exports.md.includes('EV-999') &&
      exports.md.includes('Evidence not found')
    );
  });

  // Scenario 7: No validation record -> "Validation record not available", no crash, Accept disabled
  runTest('Scenario 7: Missing validation record shows "Validation record not available" & disables Accept', () => {
    const badge = mapValidationStatusBadge(null, false, false);
    const guard = evaluateReviewSubmitGuard({
      decision: 'accept',
      comments: '',
      validationDetails: null,
      validationError: null,
      reviewedFindingsAck: false
    });
    const exports = buildRcaReportExports({
      incident: baseIncident,
      investigationOutput: baseInvestigation,
      hypotheses: baseHypotheses,
      recommendedActions: [],
      citedEvidenceRows: [],
      latestReview: null,
      latestReviewError: null,
      validationErrors: null,
      validationErrorsError: null
    });
    return (
      badge.label === 'Unavailable' &&
      !guard.allowed &&
      guard.error === 'Accept is disabled: validation did not pass.' &&
      exports.md.includes('Validation record not available') &&
      exports.txt.includes('Validation record not available')
    );
  });

  // Scenario 8: FAIL -> red failure badge, Accept disabled in UI & handler, Reject/Request More enabled
  runTest('Scenario 8: FAIL maps to red badge, blocks Accept in handler, allows Reject & Request More', () => {
    const badge = mapValidationStatusBadge(failFixture.overall_validation_status, true, false);
    const rawTone = statusTone('FAIL');
    const gate = getValidationDecisionGate(failFixture, null);
    const acceptGuard = evaluateReviewSubmitGuard({
      decision: 'accept',
      comments: 'Trying anyway',
      validationDetails: failFixture,
      validationError: null,
      reviewedFindingsAck: true
    });
    const reqMoreGuard = evaluateReviewSubmitGuard({
      decision: 'request_more',
      comments: 'Collect trace for EV-999',
      validationDetails: failFixture,
      validationError: null,
      reviewedFindingsAck: false
    });
    return (
      badge.label === 'Failed' &&
      badge.tone === 'red' &&
      rawTone.tone === 'red' &&
      rawTone.badgeClass.includes('rose-') &&
      !gate.canSelectAccept &&
      !acceptGuard.allowed &&
      acceptGuard.error === 'Accept is disabled: validation did not pass.' &&
      reqMoreGuard.allowed
    );
  });

  // Scenario 9 & Unknown status check
  runTest('Scenario 9 & unknown status: human_review_required preserved; unknown status neutral & blocks Accept', () => {
    const unknownFixture = { ...passFixture, overall_validation_status: 'PENDING_EXTERNAL' };
    const badge = mapValidationStatusBadge(unknownFixture.overall_validation_status, true, false);
    const guard = evaluateReviewSubmitGuard({
      decision: 'accept',
      comments: '',
      validationDetails: unknownFixture,
      validationError: null,
      reviewedFindingsAck: false
    });
    const parsedJson = JSON.parse(buildRcaReportExports({
      incident: baseIncident,
      investigationOutput: baseInvestigation,
      hypotheses: baseHypotheses,
      recommendedActions: [],
      citedEvidenceRows: [],
      latestReview: null,
      latestReviewError: null,
      validationErrors: warningsFixture,
      validationErrorsError: null
    }).json);
    return (
      badge.label === 'PENDING_EXTERNAL' &&
      badge.tone === 'neutral' &&
      !guard.allowed &&
      guard.error === 'Accept is disabled: validation did not pass.' &&
      parsedJson.validation.human_review_required === true
    );
  });

  // Edge case: Null / empty / unexpected-shape JSONB never crashes
  runTest('Defensive JSONB: null, empty, and unexpected-shape JSONB never crash screen/export helpers', () => {
    const weirdRow = {
      overall_validation_status: 'PASS_WITH_WARNINGS',
      validation_summary: null,
      validated_at: null,
      human_review_required: null,
      completeness_check: '{bad json',
      evidence_validation: 42,
      unsupported_claims: { unexpected: 'scalar-object-claim' },
      contradictions: 'Unexpected string contradiction',
      missing_information: { missing_metric: 'cpu_usage' }
    };
    const invalidIds = detectInvalidEvidenceIds(weirdRow, evidenceIndex);
    const exports = buildRcaReportExports({
      incident: baseIncident,
      investigationOutput: baseInvestigation,
      hypotheses: baseHypotheses,
      recommendedActions: [],
      citedEvidenceRows: [],
      latestReview: null,
      latestReviewError: null,
      validationErrors: weirdRow,
      validationErrorsError: null
    });
    return (
      Array.isArray(invalidIds) &&
      isNonEmptyJsonb(weirdRow.unsupported_claims) &&
      !isNonEmptyJsonb({}) &&
      !isNonEmptyJsonb([]) &&
      exports.md.includes('scalar-object-claim') &&
      exports.txt.includes('Unexpected string contradiction') &&
      exports.txt.includes('cpu_usage')
    );
  });

  // Edge case: Fetch / RLS / network errors
  runTest('Error handling: validation_errors RLS/network errors and review error strings clear & block Accept', () => {
    const rlsErr = mapInvestigationQueryError({ code: '42501', message: 'permission denied for table validation_errors' }, 'validation_errors');
    const netErr = mapInvestigationQueryError(new TypeError('Failed to fetch'), 'validation_errors');
    const guard = evaluateReviewSubmitGuard({
      decision: 'accept',
      comments: '',
      validationDetails: passFixture,
      validationError: rlsErr,
      reviewedFindingsAck: true
    });
    const revSummary = formatReportReviewSummary(null, new Error('RLS error'));
    const exports = buildRcaReportExports({
      incident: baseIncident,
      investigationOutput: baseInvestigation,
      hypotheses: baseHypotheses,
      recommendedActions: [],
      citedEvidenceRows: [],
      latestReview: null,
      latestReviewError: netErr,
      validationErrors: null,
      validationErrorsError: rlsErr
    });
    return (
      rlsErr.message.includes('Permission denied') &&
      rlsErr.message.includes('validation_errors') &&
      netErr.message.includes('Network error') &&
      !guard.allowed &&
      revSummary.chipText === 'Review status unavailable' &&
      exports.md.includes('Review status unavailable') &&
      exports.txt.includes('Review status unavailable')
    );
  });

  // Parity check: RCAReport JSON, MD, and TXT exports contain identical Validation + Human Review info
  runTest('Report parity: JSON, MD, and TXT exports reflect matching Validation and Human Review data', () => {
    const review = {
      decision: 'accept',
      reviewer_name: 'Ayswarya',
      created_at: '2026-11-19T02:15:00Z',
      comments: 'Confirmed DB scan matches deployment 2.4.0.'
    };
    const exports = buildRcaReportExports({
      incident: baseIncident,
      investigationOutput: baseInvestigation,
      hypotheses: baseHypotheses,
      recommendedActions: [{ title: 'Inspect query execution plan' }],
      citedEvidenceRows: [evidenceIndex.get('EV-INC-TEST-001-004')],
      latestReview: review,
      latestReviewError: null,
      validationErrors: warningsFixture,
      validationErrorsError: null
    });
    const parsed = JSON.parse(exports.json);
    return (
      parsed.validation.status_label === 'Passed with Warnings' &&
      parsed.human_review.decision === 'Accepted' &&
      parsed.human_review.reviewer_name === 'Ayswarya' &&
      exports.md.includes('Passed with Warnings') &&
      exports.md.includes('Accepted') &&
      exports.md.includes('Confirmed DB scan matches deployment 2.4.0.') &&
      exports.txt.includes('Passed with Warnings') &&
      exports.txt.includes('Accepted') &&
      exports.txt.includes('No automated remediation is performed.')
    );
  });

  return results;
}
