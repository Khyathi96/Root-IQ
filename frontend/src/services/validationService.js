/**
 * Validation Service for RootIQ
 * Queries `validation_errors` table in Supabase using the anon client only.
 */

import { getSupabase } from './supabaseClient';
import { mapInvestigationQueryError } from './investigationService';

/**
 * Fetch the latest validation_errors record for an investigation_id.
 * Ordered by validated_at descending, limit 1, maybeSingle().
 * Missing row returns { data: null, error: null } without failing.
 *
 * @param {string} id - investigation_id (UUID)
 * @returns {Promise<{ data: any | null, error: { message: string, code: string | null, hint: string | null } | null }>}
 */
export async function getValidationByInvestigation(id) {
  if (!id) {
    return { data: null, error: null };
  }

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('validation_errors')
      .select(
        'validation_id, investigation_id, incident_id, overall_validation_status, validation_summary, completeness_check, evidence_validation, unsupported_claims, contradictions, missing_information, human_review_required, validated_at, created_at'
      )
      .eq('investigation_id', id)
      .order('validated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      const mapped = mapInvestigationQueryError(error, 'validation_errors');
      console.warn(`[RootIQ] validation_errors query failed for ${id}:`, mapped);
      return { data: null, error: mapped };
    }

    return { data: data || null, error: null };
  } catch (err) {
    const mapped = mapInvestigationQueryError(err, 'validation_errors');
    console.warn(`[RootIQ] Exception in getValidationByInvestigation(${id}):`, mapped);
    return { data: null, error: mapped };
  }
}
