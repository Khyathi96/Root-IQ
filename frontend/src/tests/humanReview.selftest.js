/**
 * Self-Test Suite for Human Review Feature
 * Pure-function checks that require no network/DB calls:
 * - Decision mapping (exactly accept, reject, request_more)
 * - Comments-required rule (including whitespace-only handling)
 * - Accept-allowed rule for PASS / pass / FAIL / REVIEW / null / undefined
 * - Latest-review selection from an unsorted list by created_at
 * - Missing investigation_id error in submitReview
 * - Error-message mapping for each case in QA item 5
 */

import {
  VALID_DECISIONS,
  validateReviewComments,
  isValidationAcceptAllowed,
  getLatestReviewFromList,
  mapReviewError,
  submitReview
} from '../services/reviewService.js';

/**
 * Executes pure self-test suite and returns results array
 * @returns {Promise<Array<{ name: string, passed: boolean, detail?: string }>>}
 */
export async function runHumanReviewSelfTest() {
  const results = [];

  const runTest = (name, fn) => {
    try {
      const res = fn();
      results.push({
        name,
        passed: Boolean(res),
        detail: res ? 'OK' : 'Condition evaluated to false'
      });
    } catch (err) {
      results.push({
        name,
        passed: false,
        detail: err.message || String(err)
      });
    }
  };

  // 1. Decision mapping
  runTest('Decision mapping has exactly accept, reject, request_more', () => {
    return (
      Array.isArray(VALID_DECISIONS) &&
      VALID_DECISIONS.length === 3 &&
      VALID_DECISIONS.includes('accept') &&
      VALID_DECISIONS.includes('reject') &&
      VALID_DECISIONS.includes('request_more')
    );
  });

  // 2. Comments-required rule
  runTest('Comments-required rule (including whitespace check)', () => {
    const c1 = validateReviewComments('accept', ''); // true
    const c2 = validateReviewComments('accept', null); // true
    const c3 = validateReviewComments('accept', '   '); // true
    const c4 = !validateReviewComments('reject', ''); // false -> inverted to true
    const c5 = !validateReviewComments('reject', '   '); // false -> inverted to true
    const c6 = !validateReviewComments('reject', null); // false -> inverted to true
    const c7 = validateReviewComments('reject', 'Valid comment'); // true
    const c8 = !validateReviewComments('request_more', ''); // false -> inverted to true
    const c9 = !validateReviewComments('request_more', '  \t\n '); // false -> inverted to true
    const c10 = validateReviewComments('request_more', 'Need deeper traces'); // true

    return c1 && c2 && c3 && c4 && c5 && c6 && c7 && c8 && c9 && c10;
  });

  // 3. Accept-allowed rule for PASS / pass / FAIL / REVIEW / null / undefined
  runTest('Accept-allowed rule: only PASS (case-insensitive) allows Accept', () => {
    const p1 = isValidationAcceptAllowed('PASS') === true;
    const p2 = isValidationAcceptAllowed('pass') === true;
    const p3 = isValidationAcceptAllowed('Pass') === true;
    const p4 = isValidationAcceptAllowed('  PASS  ') === true;
    const f1 = isValidationAcceptAllowed('FAIL') === false;
    const f2 = isValidationAcceptAllowed('fail') === false;
    const r1 = isValidationAcceptAllowed('REVIEW') === false;
    const r2 = isValidationAcceptAllowed('review') === false;
    const n1 = isValidationAcceptAllowed(null) === false;
    const n2 = isValidationAcceptAllowed(undefined) === false;
    const n3 = isValidationAcceptAllowed('') === false;

    return p1 && p2 && p3 && p4 && f1 && f2 && r1 && r2 && n1 && n2 && n3;
  });

  // 4. Latest-review selection from an unsorted list
  runTest('Latest-review selection from an unsorted list', () => {
    const unsorted = [
      { id: '1', decision: 'request_more', created_at: '2026-11-01T10:00:00Z' },
      { id: '3', decision: 'accept', created_at: '2026-11-03T15:30:00Z' },
      { id: '2', decision: 'reject', created_at: '2026-11-02T12:00:00Z' }
    ];
    const latest = getLatestReviewFromList(unsorted);
    const empty = getLatestReviewFromList([]);
    const nullCase = getLatestReviewFromList(null);

    return latest?.id === '3' && latest?.decision === 'accept' && empty === null && nullCase === null;
  });

  // 5. Missing investigation_id error in submitReview
  await (async () => {
    try {
      let threw = false;
      try {
        await submitReview({ investigationId: null, decision: 'accept' });
      } catch (e) {
        threw = e.message.includes('investigationId is required');
      }
      results.push({
        name: 'submitReview throws clear Error when investigationId is missing',
        passed: threw,
        detail: threw ? 'OK' : 'Did not throw expected Error'
      });
    } catch (err) {
      results.push({
        name: 'submitReview throws clear Error when investigationId is missing',
        passed: false,
        detail: err.message
      });
    }
  })();

  // 6. Friendly error-message mapping for each case in QA item 5
  runTest('Error mapping: DB trigger "Cannot accept" message shown as is', () => {
    const mapped = mapReviewError(new Error('Cannot accept: overall_validation_status is FAIL'));
    return mapped.includes('Cannot accept: overall_validation_status is FAIL');
  });

  runTest('Error mapping: 42501 permission RLS policy', () => {
    const mapped = mapReviewError({ code: '42501', message: 'permission denied for table rca_reviews' });
    return mapped === 'Permission denied saving review (RLS policy)';
  });

  runTest('Error mapping: network / fetch failure', () => {
    const mapped = mapReviewError(new TypeError('Failed to fetch'));
    return mapped === 'Network error, review not saved';
  });

  runTest('Error mapping: comments constraint violation', () => {
    const mapped = mapReviewError({ code: '23514', message: 'new row for relation "rca_reviews" violates check constraint "rca_reviews_comments_check"' });
    return mapped === 'Comments are required for this decision';
  });

  runTest('Error mapping: missing investigation_id', () => {
    const mapped = mapReviewError(new Error('investigationId is required to submit a review'));
    return mapped === 'Investigation ID is required to submit a review';
  });

  return results;
}
