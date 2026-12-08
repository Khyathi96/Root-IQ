/**
 * Self-Test Suite for RootIQ Core Utilities
 * Run when ?selftest=1 is present in the browser URL.
 */

import {
  parseHypotheses,
  parseJsonbField,
  normalizeStringArray,
  normalizeErrors,
  getConfidenceMeta,
  splitCitations,
  getEvidenceLinks,
  statusTone,
  validateOutput
} from '../services/hypothesisUtils.js';
import {
  resolveScreenGuard,
  isStaleRequest
} from '../services/flowGuards.js';

export async function runSelfTest() {
  console.log('--- RootIQ Self-Test Execution Starting ---');

  const testResults = [];

  const assert = (description, condition) => {
    if (condition) {
      console.log(`[PASS] ${description}`);
      testResults.push({ description, pass: true });
    } else {
      console.error(`[FAIL] ${description}`);
      testResults.push({ description, pass: false });
    }
  };

  // Fixture: 3 hypotheses matching new confidence + remediation_plan schema
  const fixtureRow = {
    incident_id: 'INC-001',
    validation_status: 'passed_validation',
    human_review_required: true,
    hypotheses: [
      {
        rank: 3,
        hypothesis: 'Traffic Spike',
        rationale: 'High load observed [EV-003]',
        confidence: 15,
        remediation_plan: {
          proposed_fix: 'Evaluate WAF rate limits manually',
          human_approval_required: true
        },
        supporting_evidence_ids: ['EV-003'],
        contradictory_evidence_ids: [],
        uncertainty_and_limitations: []
      },
      {
        rank: 1,
        hypothesis: 'DB Pool Exhaustion',
        rationale: 'Connections Pegged at max [EV-001]',
        confidence: 90,
        remediation_plan: {
          proposed_fix: 'Increase HikariCP pool size and cap slow queries',
          post_fix_verification: ['Verify p99 checkout latency < 250ms', 'Confirm active connections < 70%'],
          human_approval_required: true,
          rollback_considerations: ['Restore previous HikariCP config map if DB CPU exceeds 80%']
        },
        supporting_evidence_ids: ['EV-001', 'EV-002'],
        contradictory_evidence_ids: [],
        uncertainty_and_limitations: ['Limited thread dump resolution [EV-004]']
      },
      {
        rank: 2,
        hypothesis: 'Downstream Delay',
        rationale: 'Fraud check service slow',
        confidence: 30,
        remediation_plan: {
          proposed_fix: 'Review fraud-check timeout thresholds',
          human_approval_required: true
        },
        supporting_evidence_ids: [],
        contradictory_evidence_ids: ['EV-002'],
        uncertainty_and_limitations: []
      }
    ]
  };

  const fixtureIncident = {
    id: 'INC-001',
    automated_remediation_allowed: false
  };

  const fixtureEvidence = [
    { evidence_id: 'EV-001' },
    { evidence_id: 'EV-002' },
    { evidence_id: 'EV-003' },
    { evidence_id: 'EV-004' }
  ];

  // Check 1: parseHypotheses sorts by rank ascending & preserves confidence + remediation_plan
  try {
    const parsed = parseHypotheses(fixtureRow);
    const isSortedAndMapped =
      parsed.hypotheses.length === 3 &&
      parsed.hypotheses[0].rank === 1 &&
      parsed.hypotheses[0].confidence === 90 &&
      parsed.hypotheses[0].remediation_plan?.proposed_fix === 'Increase HikariCP pool size and cap slow queries' &&
      parsed.hypotheses[0].remediation_plan?.post_fix_verification?.length === 2 &&
      parsed.hypotheses[0].remediation_plan?.rollback_considerations?.length === 1 &&
      parsed.hypotheses[0].remediation_plan?.human_approval_required === true &&
      parsed.hypotheses[1].rank === 2 &&
      parsed.hypotheses[1].confidence === 30 &&
      parsed.hypotheses[1].remediation_plan?.post_fix_verification?.length === 0 &&
      parsed.hypotheses[1].remediation_plan?.rollback_considerations?.length === 0 &&
      parsed.hypotheses[2].rank === 3 &&
      parsed.hypotheses[2].confidence === 15;
    assert('parseHypotheses sorts hypotheses by rank ascending and preserves confidence + remediation_plan', isSortedAndMapped);
  } catch (err) {
    assert('parseHypotheses execution failed: ' + err.message, false);
  }

  // Check 2: splitCitations splits "a [EV-X-1] b" into 3 parts
  try {
    const parts = splitCitations('a [EV-X-1] b');
    const isValidSplit =
      parts.length === 3 &&
      parts[0].value === 'a ' &&
      parts[1].type === 'evidence' &&
      parts[1].value === 'EV-X-1' &&
      parts[2].value === ' b';
    assert('splitCitations splits "a [EV-X-1] b" into 3 parts correctly', isValidSplit);
  } catch (err) {
    assert('splitCitations execution failed: ' + err.message, false);
  }

  // Check 3: getEvidenceLinks returns supports/contradicts/cited correctly
  try {
    const links1 = getEvidenceLinks('EV-001', fixtureRow.hypotheses);
    const links2 = getEvidenceLinks('EV-002', fixtureRow.hypotheses);
    const links4 = getEvidenceLinks('EV-004', fixtureRow.hypotheses);

    const isLinksCorrect =
      links1.supports.includes(1) &&
      links2.supports.includes(1) &&
      links2.contradicts.includes(2) &&
      links4.cited.includes(1);
    assert('getEvidenceLinks computes supports/contradicts/cited correctly', isLinksCorrect);
  } catch (err) {
    assert('getEvidenceLinks execution failed: ' + err.message, false);
  }

  // Check 4: statusTone mapping
  try {
    const passTone = statusTone('passed_validation').tone === 'green';
    const failTone = statusTone('validation_failed').tone === 'red';
    const neutralTone = statusTone('pending_review').tone === 'neutral';

    assert('statusTone maps green (pass/valid), red (fail/error), neutral correctly', passTone && failTone && neutralTone);
  } catch (err) {
    assert('statusTone execution failed: ' + err.message, false);
  }

  // Check 5: validateOutput catches duplicate rank, non-array, missing evidence ID
  try {
    const validRes = validateOutput(fixtureRow, fixtureIncident, fixtureEvidence);
    const validPassed = validRes.isPass && validRes.warnings.length === 0;

    const dupRow = {
      ...fixtureRow,
      hypotheses: [
        { rank: 1, hypothesis: 'H1' },
        { rank: 1, hypothesis: 'H2' }
      ]
    };
    const dupRes = validateOutput(dupRow, fixtureIncident, fixtureEvidence);
    const caughtDup = dupRes.warnings.some(w => w.toLowerCase().includes('duplicate'));

    const nonArrayRow = { ...fixtureRow, hypotheses: 'invalid' };
    const nonArrayRes = validateOutput(nonArrayRow, fixtureIncident, fixtureEvidence);
    const caughtNonArray = nonArrayRes.warnings.some(w => w.toLowerCase().includes('not an array'));

    const missingEvRow = {
      ...fixtureRow,
      hypotheses: [
        { rank: 1, hypothesis: 'H1', supporting_evidence_ids: ['EV-UNKNOWN-999'] }
      ]
    };
    const missingEvRes = validateOutput(missingEvRow, fixtureIncident, fixtureEvidence);
    const caughtMissingEv = missingEvRes.warnings.some(w => w.toLowerCase().includes('not found'));

    assert(
      'validateOutput catches duplicate rank, non-array, and missing evidence ID',
      validPassed && caughtDup && caughtNonArray && caughtMissingEv
    );
  } catch (err) {
    assert('validateOutput execution failed: ' + err.message, false);
  }

  // Check 6: Decision mapping (exactly accept, reject, request_more)
  try {
    const { VALID_DECISIONS } = await import('../services/reviewService.js');
    const isExactDecisions =
      Array.isArray(VALID_DECISIONS) &&
      VALID_DECISIONS.length === 3 &&
      VALID_DECISIONS.includes('accept') &&
      VALID_DECISIONS.includes('reject') &&
      VALID_DECISIONS.includes('request_more');
    assert('reviewService supports exactly accept, reject, request_more decisions', isExactDecisions);
  } catch (err) {
    assert('Decision mapping check failed: ' + err.message, false);
  }

  // Check 7: Comments required rule (reject and request_more require non-empty comments, accept optional)
  try {
    const { validateReviewComments } = await import('../services/reviewService.js');
    const acceptValidWithoutComments = validateReviewComments('accept', '');
    const rejectInvalidWithoutComments = !validateReviewComments('reject', '   ');
    const rejectValidWithComments = validateReviewComments('reject', 'Needs more trace data');
    const reqMoreInvalidWithoutComments = !validateReviewComments('request_more', '');
    const reqMoreValidWithComments = validateReviewComments('request_more', 'Need memory metrics');

    const isCommentsRuleValid =
      acceptValidWithoutComments &&
      rejectInvalidWithoutComments &&
      rejectValidWithComments &&
      reqMoreInvalidWithoutComments &&
      reqMoreValidWithComments;

    assert('Comments are required for reject and request_more, optional for accept', isCommentsRuleValid);
  } catch (err) {
    assert('Comments required check failed: ' + err.message, false);
  }

  // Check 8: Missing investigation_id error in submitReview
  try {
    const { submitReview } = await import('../services/reviewService.js');
    let threw = false;
    try {
      await submitReview({ investigationId: null, decision: 'accept' });
    } catch (e) {
      threw = e.message.includes('investigationId is required');
    }
    assert('submitReview throws error when investigationId is missing', threw);
  } catch (err) {
    assert('Missing investigation_id check failed: ' + err.message, false);
  }

  // Run Human Review comprehensive test suite
  try {
    const { runHumanReviewSelfTest } = await import('../tests/humanReview.selftest.js');
    const hrResults = await runHumanReviewSelfTest();
    for (const r of hrResults) {
      assert(r.name, r.passed);
    }
  } catch (err) {
    assert('runHumanReviewSelfTest execution failed: ' + err.message, false);
  }

  // Run Validation + Human Review + RCA Report flow fixture tests
  try {
    const { runValidationFlowSelfTest } = await import('../tests/validationFlow.selftest.js');
    const valResults = await runValidationFlowSelfTest();
    for (const r of valResults) {
      assert(r.name, r.passed);
    }
  } catch (err) {
    assert('runValidationFlowSelfTest execution failed: ' + err.message, false);
  }

  // Check 9: Safe parsing for hypotheses missing keys, confidence (0 & missing), remediation_plan object, string subfields, and non-arrays
  try {
    const malformedRow = {
      hypotheses: [
        {
          rank: 'bad',
          hypothesis: null,
          rationale: '',
          confidence: 0,
          remediation_plan: JSON.stringify({
            proposed_fix: 'Inspect pg_stat_activity locks',
            human_approval_required: true
          }),
          supporting_evidence_ids: 'EV-001',
          contradictory_evidence_ids: 123,
          uncertainty_and_limitations: 'Single window only'
        }
      ]
    };
    const parsed = parseHypotheses(malformedRow);
    const h = parsed.hypotheses[0];
    const confHigh = getConfidenceMeta(70);
    const confMed = getConfidenceMeta(55);
    const confLow = getConfidenceMeta(15);
    const confZero = getConfidenceMeta(0);
    const confMissing = getConfidenceMeta(null);

    const ok =
      parsed.error === null &&
      h.rank === 1 &&
      h.hypothesis === '—' &&
      h.rationale === '—' &&
      h.confidence === 0 &&
      h.remediation_plan?.proposed_fix === 'Inspect pg_stat_activity locks' &&
      h.remediation_plan?.human_approval_required === true &&
      Array.isArray(h.remediation_plan?.post_fix_verification) &&
      h.remediation_plan.post_fix_verification.length === 0 &&
      Array.isArray(h.remediation_plan?.rollback_considerations) &&
      h.remediation_plan.rollback_considerations.length === 0 &&
      confHigh.level === 'high' &&
      confMed.level === 'medium' &&
      confLow.level === 'low' &&
      confZero.level === 'low' &&
      confZero.percentText === '0%' &&
      confMissing.level === 'missing' &&
      confMissing.percentText === '—' &&
      Array.isArray(h.supporting_evidence_ids) &&
      h.supporting_evidence_ids[0] === 'EV-001' &&
      Array.isArray(h.contradictory_evidence_ids) &&
      h.contradictory_evidence_ids.length === 0 &&
      Array.isArray(h.uncertainty_and_limitations) &&
      h.uncertainty_and_limitations[0] === 'Single window only';

    const nonArr = parseHypotheses({ hypotheses: { a: 1 } });
    const nonArrOk = nonArr.hypotheses.length === 0 && nonArr.error === 'hypotheses is not an array';
    assert('parseHypotheses safely handles confidence (0/missing/tiers), remediation_plan objects, missing keys, and non-arrays', ok && nonArrOk);
  } catch (err) {
    assert('parseHypotheses malformed check failed: ' + err.message, false);
  }

  // Check 10: Safe jsonb parsing (parseJsonbField & normalizeStringArray)
  try {
    const obj = parseJsonbField('{"latency_ms":1800}', null);
    const arrFromStr = normalizeStringArray('Single limitation note');
    const arrFromJson = normalizeStringArray('["A","B"]');
    const arrFromNum = normalizeStringArray(42);
    const ok =
      obj?.latency_ms === 1800 &&
      arrFromStr.length === 1 &&
      arrFromStr[0] === 'Single limitation note' &&
      arrFromJson.length === 2 &&
      arrFromNum.length === 0;
    assert('parseJsonbField and normalizeStringArray safely coerce strings and non-arrays', ok);
  } catch (err) {
    assert('jsonb parsing check failed: ' + err.message, false);
  }

  // Check 11: validateOutput catches real incident.incident_id mismatch
  try {
    const realInc = { incident_id: 'INC-999' };
    const mismatch = validateOutput(fixtureRow, realInc, fixtureEvidence);
    assert(
      'validateOutput detects mismatch against real incident.incident_id',
      Boolean(mismatch.hardError && mismatch.hardError.includes('INC-999'))
    );
  } catch (err) {
    assert('validateOutput incident_id mismatch check failed: ' + err.message, false);
  }

  // Check 12: Flow guards (unknown screen, missing incident, direct nav with no investigation, stale request)
  try {
    const unknown = resolveScreenGuard({ currentScreen: 'bogus', hasIncident: true, hasInvestigationOutput: true });
    const noInc = resolveScreenGuard({ currentScreen: 'evidence', hasIncident: false, hasInvestigationOutput: false });
    const noInv = resolveScreenGuard({ currentScreen: 'results', hasIncident: true, hasInvestigationOutput: false });
    const runningInv = resolveScreenGuard({ currentScreen: 'progress', hasIncident: true, hasInvestigationOutput: false, isRunning: true });
    const validRes = resolveScreenGuard({ currentScreen: 'human-review', hasIncident: true, hasInvestigationOutput: true });
    const staleTrue = isStaleRequest(1, 2, false) && isStaleRequest(2, 2, true);
    const staleFalse = !isStaleRequest(2, 2, false);

    assert(
      'flowGuards handles unknown screen, missing incident/investigation, and stale requests',
      unknown.screen === 'selection' &&
      noInc.screen === 'empty' &&
      noInv.screen === 'empty' &&
      runningInv.screen === 'progress' &&
      validRes.screen === 'human-review' &&
      staleTrue &&
      staleFalse
    );
  } catch (err) {
    assert('flowGuards check failed: ' + err.message, false);
  }

  // Check 13: normalizeErrors handles curly-brace strings, quoted commas, arrays, and empty values
  try {
    const single = normalizeErrors('{Hypothesis 2 lists EV-TEST-001-009 in both lists}');
    const multiQuoted = normalizeErrors('{"Error 1, with comma", Simple error, "Third, quoted"}');
    const arr = normalizeErrors(['Err A', ' Err B ']);
    const emptyBrace = normalizeErrors('{}');
    const emptyStr = normalizeErrors('');
    const ok =
      single.length === 1 &&
      single[0] === 'Hypothesis 2 lists EV-TEST-001-009 in both lists' &&
      multiQuoted.length === 3 &&
      multiQuoted[0] === 'Error 1, with comma' &&
      multiQuoted[1] === 'Simple error' &&
      multiQuoted[2] === 'Third, quoted' &&
      arr.length === 2 &&
      arr[1] === 'Err B' &&
      emptyBrace.length === 0 &&
      emptyStr.length === 0;
    assert('normalizeErrors parses curly-brace strings, quoted commas, arrays, and empties', ok);
  } catch (err) {
    assert('normalizeErrors check failed: ' + err.message, false);
  }

  const passedCount = testResults.filter(r => r.pass).length;
  const summary = { passed: passedCount, total: testResults.length, results: testResults };
  if (typeof window !== 'undefined') {
    window.__ROOTIQ_SELFTEST__ = summary;
    window.dispatchEvent(new CustomEvent('rootiq-selftest-complete', { detail: summary }));
  }
  console.log(`--- RootIQ Self-Test Summary: ${passedCount}/${testResults.length} PASSED ---`);
  return summary;
}
