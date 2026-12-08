/**
 * Human Review Service for RootIQ
 * Manages saving and querying human review decisions in Supabase table `rca_reviews`.
 * Also queries `validation_errors` for investigation validation status.
 */

import { getSupabase } from './supabaseClient.js';

// Hardcoded for MVP; authentication will replace this with real user profile
export const REVIEWER_NAME = 'Ayswarya';

/**
 * Valid decisions allowed by rca_reviews constraint: 'accept' | 'reject' | 'request_more'
 */
export const VALID_DECISIONS = ['accept', 'reject', 'request_more'];

/**
 * Pure check: returns true if and only if overall_validation_status, compared case-insensitively, equals 'PASS'.
 * @param {string | null | undefined} status
 * @returns {boolean}
 */
export function isValidationAcceptAllowed(status) {
  return Boolean(status && String(status).trim().toUpperCase() === 'PASS');
}

/**
 * Pure helper: returns latest review from an unsorted or sorted array of reviews by created_at.
 * @param {Array<object>} list
 * @returns {object | null}
 */
export function getLatestReviewFromList(list) {
  if (!Array.isArray(list) || list.length === 0) return null;
  return [...list].sort((a, b) => {
    const timeA = new Date(a.created_at || 0).getTime();
    const timeB = new Date(b.created_at || 0).getTime();
    return timeB - timeA;
  })[0] || null;
}

/**
 * Check if decision requires non-empty comments
 * @param {string} decision
 * @param {string} [comments]
 * @returns {boolean}
 */
export function validateReviewComments(decision, comments) {
  if (decision === 'reject' || decision === 'request_more') {
    return Boolean(comments && String(comments).trim().length > 0);
  }
  return true;
}

/**
 * Map friendly error message
 * @param {any} err
 * @returns {string}
 */
export function mapReviewError(err) {
  if (!err) return 'An unexpected error occurred while saving review.';
  const msg = err.message || String(err);
  const code = err.code || '';

  if (typeof msg === 'string' && msg.includes('Cannot accept')) {
    return msg;
  }
  if (msg.toLowerCase().includes('investigationid is required') || msg.toLowerCase().includes('missing investigation_id') || msg.toLowerCase().includes('investigation_id is required')) {
    return 'Investigation ID is required to submit a review';
  }
  if (code === '42501' || msg.includes('42501') || msg.toLowerCase().includes('permission denied') || msg.toLowerCase().includes('policy')) {
    return 'Permission denied saving review (RLS policy)';
  }
  if (msg.toLowerCase().includes('failed to fetch') || msg.toLowerCase().includes('network') || msg.toLowerCase().includes('load failed')) {
    return 'Network error, review not saved';
  }
  if (msg.toLowerCase().includes('check constraint') || msg.toLowerCase().includes('comments') || msg.toLowerCase().includes('rca_reviews_comments_check')) {
    return 'Comments are required for this decision';
  }

  return msg;
}

/**
 * Fetch latest review for an investigation_id
 * @param {string} investigationId
 * @returns {Promise<{ data: any | null, error: any | null }>}
 */
export async function getLatestReview(investigationId) {
  if (!investigationId) {
    return { data: null, error: null };
  }

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('rca_reviews')
      .select('*')
      .eq('investigation_id', investigationId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error('[RootIQ] Error fetching latest review:', error);
      return { data: null, error };
    }

    return { data: data || null, error: null };
  } catch (err) {
    console.error('[RootIQ] Exception in getLatestReview:', err);
    return { data: null, error: err };
  }
}

/**
 * Fetch full review history for an investigation_id (newest first)
 * @param {string} investigationId
 * @returns {Promise<{ data: any[], error: any | null }>}
 */
export async function getReviewHistory(investigationId) {
  if (!investigationId) {
    return { data: [], error: null };
  }

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('rca_reviews')
      .select('*')
      .eq('investigation_id', investigationId)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('[RootIQ] Error fetching review history:', error);
      return { data: [], error };
    }

    return { data: data || [], error: null };
  } catch (err) {
    console.error('[RootIQ] Exception in getReviewHistory:', err);
    return { data: [], error: err };
  }
}

/**
 * Fetch latest validation_errors record for an investigation_id.
 * Returns { data: row | null, error: any | null }.
 * @param {string} investigationId
 * @returns {Promise<{ data: any | null, error: any | null }>}
 */
export async function getValidationDetails(investigationId) {
  if (!investigationId) {
    return { data: null, error: null };
  }

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('validation_errors')
      .select('validation_id, investigation_id, incident_id, overall_validation_status, validation_summary, completeness_check, evidence_validation, unsupported_claims, contradictions, missing_information, human_review_required, validated_at, created_at')
      .eq('investigation_id', investigationId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.warn('[RootIQ] validation_errors query returned:', error.message || error);
      return { data: null, error };
    }

    return { data: data || null, error: null };
  } catch (err) {
    console.warn('[RootIQ] Exception in getValidationDetails:', err);
    return { data: null, error: err };
  }
}

/**
 * Fetch validation status from validation_errors table:
 * returns latest validation_errors row's overall_validation_status, or null if no row.
 * @param {string} investigationId
 * @returns {Promise<{ data: string | null, error: any | null }>}
 */
export async function getValidationStatus(investigationId) {
  const { data, error } = await getValidationDetails(investigationId);
  if (error) {
    return { data: null, error };
  }
  return { data: data?.overall_validation_status || null, error: null };
}

/**
 * Submit human review decision into rca_reviews table
 * Table schema: id uuid, investigation_id uuid, reviewer_id uuid null, reviewer_name text, decision text, comments text null, created_at timestamptz
 *
 * @param {object} params
 * @param {string} params.investigationId
 * @param {'accept'|'reject'|'request_more'} params.decision
 * @param {string} [params.comments]
 * @returns {Promise<{ data: any | null, error: any | null }>}
 */
export async function submitReview({ investigationId, decision, comments }) {
  if (!investigationId) {
    throw new Error('investigationId is required to submit a review');
  }

  if (!VALID_DECISIONS.includes(decision)) {
    throw new Error(`Invalid decision "${decision}". Must be one of: ${VALID_DECISIONS.join(', ')}`);
  }

  const trimmedComments = comments && String(comments).trim().length > 0 ? String(comments).trim() : null;

  if ((decision === 'reject' || decision === 'request_more') && !trimmedComments) {
    const err = new Error('Comments are required for this decision');
    return { data: null, error: { message: err.message, original: err } };
  }

  try {
    const supabase = getSupabase();
    const payload = {
      investigation_id: investigationId,
      reviewer_name: REVIEWER_NAME,
      decision,
      comments: trimmedComments
    };

    const { data, error } = await supabase
      .from('rca_reviews')
      .insert(payload)
      .select()
      .single();

    if (error) {
      const friendlyMsg = mapReviewError(error);
      console.error('[RootIQ] Error inserting into rca_reviews:', error, 'mapped to:', friendlyMsg);
      return { data: null, error: { message: friendlyMsg, code: error.code, original: error } };
    }

    return { data, error: null };
  } catch (err) {
    const friendlyMsg = mapReviewError(err);
    console.error('[RootIQ] Exception in submitReview:', err, 'mapped to:', friendlyMsg);
    return { data: null, error: { message: friendlyMsg, original: err } };
  }
}
