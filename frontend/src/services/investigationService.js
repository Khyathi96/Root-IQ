/**
 * Investigation Service for RootIQ
 * Phase 2: Queries investigation_outputs table by investigation_id.
 * Stubs maintained for Phase 3 (hypotheses) and Phase 4 (RCA synthesis report).
 */

import { getSupabase } from './supabaseClient';

const loggedOutputIds = new Set();
const loggedValidationIds = new Set();

const VALIDATION_ERROR_LOG_FIELDS = [
  'overall_validation_status',
  'validation_summary',
  'completeness_check',
  'evidence_validation',
  'unsupported_claims',
  'contradictions',
  'missing_information',
  'human_review_required',
  'validated_at'
];

/**
 * Maps Supabase / network / missing-id errors into user-friendly error objects.
 *
 * @param {any} err
 * @param {string} [tableName]
 * @returns {{ message: string, code: string | null, hint: string | null, original: any }}
 */
export function mapInvestigationQueryError(err, tableName = 'investigation_outputs') {
  const rawMsg = err?.message ? String(err.message) : String(err || 'Unknown database error');
  const code = err?.code ? String(err.code) : null;
  const lower = rawMsg.toLowerCase();

  if (
    code === '42501' ||
    code === 'PGRST301' ||
    lower.includes('permission denied') ||
    lower.includes('row-level security') ||
    lower.includes('policy')
  ) {
    return {
      message: `Permission denied reading "${tableName}" (Supabase RLS policy).`,
      code,
      hint: `Ensure the anon role has SELECT policy access on the "${tableName}" table in Supabase.`,
      original: err
    };
  }

  if (lower.includes('failed to fetch') || lower.includes('network') || lower.includes('load failed')) {
    return {
      message: `Network error connecting to Supabase while reading "${tableName}".`,
      code,
      hint: 'Check your internet connection and Supabase configuration, then retry.',
      original: err
    };
  }

  return {
    message: rawMsg,
    code,
    hint: err?.hint || null,
    original: err
  };
}

/**
 * Fetch a single investigation_outputs row by investigation_id from Supabase.
 *
 * @param {string} investigationId
 * @returns {Promise<{ data: any | null, error: any | null }>}
 */
export async function fetchInvestigationOutputById(investigationId) {
  if (!investigationId) {
    return {
      data: null,
      error: {
        message: 'Investigation ID is missing. Select an incident and run an investigation.',
        code: 'MISSING_ID',
        hint: 'Return to Incident Selection and click Run Investigation.'
      }
    };
  }

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('investigation_outputs')
      .select('investigation_id, incident_id, hypotheses, validation_status, human_review_required, created_at, updated_at, errors')
      .eq('investigation_id', investigationId)
      .maybeSingle();

    if (error) {
      const mapped = mapInvestigationQueryError(error, 'investigation_outputs');
      console.warn(`[RootIQ] Error fetching investigation_outputs for ${investigationId}:`, mapped);
      return { data: null, error: mapped };
    }

    if (!data) {
      return {
        data: null,
        error: {
          message: `No investigation_outputs row found for investigation_id "${investigationId}".`,
          code: 'NOT_FOUND',
          hint: 'This may indicate a Supabase Row Level Security (RLS) restriction for the anon role or an uncommitted output record.'
        }
      };
    }

    if (!loggedOutputIds.has(data.investigation_id)) {
      loggedOutputIds.add(data.investigation_id);
      console.log('[RootIQ Discovery] Sample investigation_outputs row:', data);
      console.log('[RootIQ Discovery] investigation_outputs.errors:', data.errors);
      console.log('[RootIQ Discovery] hypotheses type/shape:', typeof data.hypotheses, Array.isArray(data.hypotheses) ? `Array (length: ${data.hypotheses.length})` : data.hypotheses);
      if (Array.isArray(data.hypotheses) && data.hypotheses.length > 0) {
        console.log('[RootIQ Discovery] Sample hypothesis keys:', Object.keys(data.hypotheses[0]));
      }
    }

    return { data, error: null };
  } catch (err) {
    const mapped = mapInvestigationQueryError(err, 'investigation_outputs');
    console.warn(`[RootIQ] Exception in fetchInvestigationOutputById:`, mapped);
    return { data: null, error: mapped };
  }
}

/**
 * Fetch the latest investigation_outputs row for a specific incident_id from Supabase.
 * Ordered by created_at descending, limit 1.
 *
 * @param {string} incidentId
 * @returns {Promise<{ data: any | null, error: any | null }>}
 */
export async function fetchLatestInvestigationOutputForIncident(incidentId) {
  if (!incidentId) {
    return {
      data: null,
      error: {
        message: 'Incident ID is required.',
        code: 'MISSING_ID',
        hint: null
      }
    };
  }

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('investigation_outputs')
      .select('investigation_id, incident_id, hypotheses, validation_status, human_review_required, created_at, updated_at, errors')
      .eq('incident_id', incidentId)
      .order('created_at', { ascending: false })
      .limit(1);

    if (error) {
      const mapped = mapInvestigationQueryError(error, 'investigation_outputs');
      console.warn(`[RootIQ] Error fetching latest investigation_outputs for incident ${incidentId}:`, mapped);
      return { data: null, error: mapped };
    }

    const row = data?.[0] || null;
    if (row && !loggedOutputIds.has(row.investigation_id)) {
      loggedOutputIds.add(row.investigation_id);
      console.log('[RootIQ Discovery] Found latest investigation_outputs row for incident:', row);
      console.log('[RootIQ Discovery] investigation_outputs.errors:', row.errors);
      console.log('[RootIQ Discovery] Hypotheses shape in output:', typeof row.hypotheses, row.hypotheses);
    }
    return { data: row, error: null };
  } catch (err) {
    const mapped = mapInvestigationQueryError(err, 'investigation_outputs');
    console.warn(`[RootIQ] Exception in fetchLatestInvestigationOutputForIncident:`, mapped);
    return { data: null, error: mapped };
  }
}

/**
 * Fetch the latest validation_errors row for a specific investigation_id.
 * Ordered by created_at descending, maybeSingle.
 * Missing row is valid and returns { data: null, error: null } without failing.
 *
 * @param {string} investigationId
 * @returns {Promise<{ data: any | null, error: any | null }>}
 */
export async function fetchValidationErrorsByInvestigationId(investigationId) {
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
      const mapped = mapInvestigationQueryError(error, 'validation_errors');
      console.warn('[RootIQ] validation_errors query failed:', mapped);
      return { data: null, error: mapped };
    }

    if (data && !loggedValidationIds.has(investigationId)) {
      loggedValidationIds.add(investigationId);
      for (const field of VALIDATION_ERROR_LOG_FIELDS) {
        console.log(`[RootIQ Discovery] validation_errors.${field}:`, data[field]);
      }
    }

    return { data: data || null, error: null };
  } catch (err) {
    const mapped = mapInvestigationQueryError(err, 'validation_errors');
    console.warn('[RootIQ] Exception in fetchValidationErrorsByInvestigationId:', mapped);
    return { data: null, error: mapped };
  }
}

/**
 * Fetch hypotheses for an incident.
 * // TODO Phase 3: n8n workflow will populate the investigation_outputs table with AI-generated hypotheses.
 */
export async function fetchHypotheses(incidentId) {
  return { data: null, error: null };
}

/**
 * Fetch RCA final synthesis report for an incident.
 * // TODO Phase 4: populated from approved RCA synthesis record.
 */
export async function fetchRcaReport(incidentId) {
  return { data: null, error: null };
}
