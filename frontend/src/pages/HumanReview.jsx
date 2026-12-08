import React, { useState, useEffect } from 'react';
import EvidenceChip from '../components/EvidenceChip';
import { InvestigationErrorsBanner, DefensiveJsonbValue } from '../components/ValidationDetailsPanel';
import { formatUtcDateTime } from './IncidentSelection';
import { getConfidenceMeta, isNonEmptyJsonb, parseJsonbField, splitCitations, statusTone } from '../services/hypothesisUtils';
import {
  getReviewHistory,
  submitReview
} from '../services/reviewService';
import {
  getValidationDecisionGate,
  evaluateReviewSubmitGuard
} from '../services/validationDisplayUtils';
import { getEvidenceLabel } from '../services/evidenceLabels';

export default function HumanReview({
  incident,
  investigationOutput,
  hypotheses: rawHypotheses,
  evidenceIndex: rawEvidenceIndex,
  latestReview: propLatestReview,
  validationErrors: propValidationErrors = null,
  validationErrorsError: propValidationErrorsError = null,
  onBack,
  onSubmitDecision,
  onViewAllEvidence,
  onViewEvidence
}) {
  const hypotheses = Array.isArray(rawHypotheses) ? rawHypotheses : [];
  const evidenceIndex = rawEvidenceIndex || new Map();
  const [selectedDecision, setSelectedDecision] = useState('accept');
  const [comments, setComments] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [validationError, setValidationError] = useState(null);
  const [reviewedFindingsAck, setReviewedFindingsAck] = useState(false);
  const [reviewHistory, setReviewHistory] = useState([]);
  const [latestSubmittedReview, setLatestSubmittedReview] = useState(propLatestReview || null);

  const validationDetails = propValidationErrors || null;
  const validationLoadError = propValidationErrorsError || null;
  const validationStatusValue = validationDetails?.overall_validation_status || null;
  const validationGate = getValidationDecisionGate(validationDetails, validationLoadError);

  // Sync prop changes for latestReview
  useEffect(() => {
    setLatestSubmittedReview(propLatestReview || null);
  }, [propLatestReview]);

  const incidentId = incident?.incident_id || '—';
  const service = incident?.affected_service || '—';
  const investigationId = investigationOutput?.investigation_id || null;

  const hasRealInvestigation = Boolean(investigationOutput);
  const rank1 = hasRealInvestigation && hypotheses.length > 0 ? hypotheses[0] : null;
  const rank1ConfidenceMeta = getConfidenceMeta(rank1?.confidence);
  const rank1Plan = rank1?.remediation_plan || null;

  // Reset warning acknowledgement when investigation or validation changes
  useEffect(() => {
    setReviewedFindingsAck(false);
  }, [investigationId, propValidationErrors]);

  // Load review history only (validation state comes from App.tsx props with no duplicate fetch)
  useEffect(() => {
    setReviewHistory([]);

    if (!investigationId) {
      return;
    }

    let isMounted = true;
    getReviewHistory(investigationId).then((histRes) => {
      if (!isMounted) return;
      if (histRes.data && histRes.data.length > 0) {
        setReviewHistory(histRes.data);
        setLatestSubmittedReview((prev) => prev || histRes.data[0]);
      }
    }).catch((err) => {
      console.warn('[RootIQ] Failed loading review history:', err);
    });

    return () => { isMounted = false; };
  }, [investigationId]);

  // Keep Accept deselected whenever validation does not allow it
  useEffect(() => {
    if (!validationGate.canSelectAccept && selectedDecision === 'accept') {
      setSelectedDecision('request_more');
    }
  }, [validationGate.canSelectAccept, selectedDecision]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError(null);
    setValidationError(null);

    // Enforce acceptance & comments rules BEFORE calling existing review save
    const guard = evaluateReviewSubmitGuard({
      decision: selectedDecision,
      comments,
      validationDetails,
      validationError: validationLoadError,
      reviewedFindingsAck
    });
    if (!guard.allowed) {
      setValidationError(guard.error);
      return;
    }

    if (!investigationId) {
      setSubmitError('Investigation ID is missing. Cannot record review decision.');
      return;
    }

    setIsSubmitting(true);

    try {
      const { data, error } = await submitReview({
        investigationId,
        decision: selectedDecision,
        comments
      });

      if (error) {
        setSubmitError(error.message || 'Failed to save review');
        setIsSubmitting(false);
        return;
      }

      // Success! Update local state and history
      setLatestSubmittedReview(data);
      setReviewHistory(prev => [data, ...prev.filter(r => r.id !== data.id)]);
      setIsSubmitting(false);

      if (onSubmitDecision) {
        onSubmitDecision(data);
      }
    } catch (err) {
      setSubmitError(err.message || 'Failed to submit review');
      setIsSubmitting(false);
    }
  };

  const renderTextWithEvidenceChips = (text) => {
    if (typeof text !== 'string' || !text.trim()) return null;
    const parts = splitCitations(text, evidenceIndex);
    return parts.map((part, i) => {
      if (part.type === 'evidence') {
        return (
          <span key={i} className="mx-0.5 inline-block align-middle">
            <EvidenceChip id={part.value} evidenceIndex={evidenceIndex} onOpen={onViewEvidence} />
          </span>
        );
      }
      return <span key={i}>{part.value}</span>;
    });
  };

  const stripInlineEvidenceIds = (text) => {
    if (typeof text !== 'string' || !text.trim()) return text;
    const parts = splitCitations(text, evidenceIndex);
    const cleaned = parts
      .filter((part) => part.type === 'text')
      .map((part) => part.value)
      .join(' ')
      .replace(/\bEV-[A-Za-z0-9-]+\b/g, '')
      .replace(/\(\s*[,;\s]*\)/g, '')
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')')
      .replace(/\s+([.,;:!?])/g, '$1')
      .replace(/,\s*([.,;:!?])/g, '$1')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return cleaned || text;
  };

  const getSourceIcon = (sourceType) => {
    const map = {
      metric: 'monitoring',
      log: 'description',
      trace: 'account_tree',
      deployment: 'rocket_launch',
      dependency: 'hub'
    };
    return map[String(sourceType).toLowerCase()] || 'fact_check';
  };

  return (
    <div className="flex flex-col w-full">
      {/* Breadcrumbs matching approved Stitch screen */}
      <div className="flex flex-wrap items-center justify-between gap-space-md mb-space-xl">
        <div className="flex items-center gap-space-sm text-on-surface-variant font-label-md text-label-md">
          <button
            onClick={onBack}
            className="hover:text-primary transition-colors flex items-center gap-space-xs cursor-pointer"
            type="button"
          >
            <span>Investigations</span>
          </button>
          <span className="text-outline-variant">/</span>
          <span className="text-on-surface font-semibold font-code-sm text-code-sm">
            {incidentId}
          </span>
          <span className="text-outline-variant">/</span>
          <span className="text-on-surface font-semibold">Human Review</span>
        </div>

        {/* Live Status Pill matching approved Stitch screen */}
        <div className="flex items-center gap-space-sm flex-wrap">
          {(hasRealInvestigation || validationStatusValue) && (
            <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${
              validationStatusValue ? validationGate.badgeClass : statusTone(investigationOutput?.validation_status).badgeClass
            }`}>
              <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
              Validation: {validationStatusValue ? validationGate.badgeLabel : (investigationOutput?.validation_status || '—')}
            </span>
          )}
          {(hasRealInvestigation || typeof validationDetails?.human_review_required === 'boolean') && (() => {
            const hrReq = typeof validationDetails?.human_review_required === 'boolean'
              ? validationDetails.human_review_required
              : investigationOutput?.human_review_required;
            return (
              <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${
                hrReq === true
                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                  : hrReq === false
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-surface-container-high text-on-surface-variant border border-outline-variant/30'
              }`}>
                Human review required: {typeof hrReq === 'boolean' ? (hrReq ? 'Yes' : 'No') : '—'}
              </span>
            );
          })()}
        </div>
      </div>

      {/* Primary Review Banner matching approved Stitch screen */}
      <div className="relative overflow-hidden bg-surface-container-lowest rounded-xl shadow-xs p-space-xl mb-space-xl border border-surface-container-high/40">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-space-lg">
          <div className="flex flex-col">
            <h1 className="font-headline-lg text-headline-lg text-on-surface font-bold">
              {(validationDetails?.human_review_required ?? investigationOutput?.human_review_required) === false
                ? 'Human Review'
                : 'Human Review Required'}
            </h1>
            <p className="font-body-md text-body-md text-on-surface-variant mt-0.5">
              Review automated investigation findings and confirm the root cause determination.
            </p>
          </div>

          {/* Quick Facts */}
          <div className="flex items-center gap-space-xl shrink-0 self-start md:self-auto">
            <div className="flex flex-col gap-1">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase font-semibold">CONFIDENCE</span>
              {hasRealInvestigation && rank1ConfidenceMeta.hasValue ? (
                <div className="flex flex-col gap-1">
                  <span className={`font-label-md text-xs px-2.5 py-0.5 rounded-full font-bold border self-start whitespace-nowrap ${rank1ConfidenceMeta.badgeClass}`}>
                    {rank1ConfidenceMeta.percentText} · {rank1ConfidenceMeta.tier}
                  </span>
                  <div className="w-24 h-1.5 rounded-full bg-surface-container-high overflow-hidden">
                    <div
                      className={`h-full rounded-full ${rank1ConfidenceMeta.barClass}`}
                      style={{ width: `${rank1ConfidenceMeta.barWidth}%` }}
                    />
                  </div>
                </div>
              ) : (
                <span
                  className="font-headline-sm text-headline-sm text-on-surface font-bold cursor-help"
                  title={hasRealInvestigation ? 'Confidence not provided' : undefined}
                >
                  —
                </span>
              )}
            </div>
            <div className="flex flex-col">
              <span className="font-label-sm text-label-sm text-on-surface-variant uppercase font-semibold">HYPOTHESIS</span>
              <span className="font-headline-sm text-headline-sm text-primary font-bold">
                {hasRealInvestigation ? 'Rank #1 Primary' : '—'}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Investigation Errors Banner (shown only if investigation_outputs.errors is non-empty) */}
      <div className="mb-space-lg">
        <InvestigationErrorsBanner errors={investigationOutput?.errors} />
      </div>

      {/* Main Content: Two-Column Diagnostic & Decision Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-space-xl items-start">
        {/* LEFT COLUMN: Diagnostic Context & Evidence Stack (7 Cols) */}
        <div className="lg:col-span-7 flex flex-col gap-space-xl">
          {/* Card: Investigation Summary */}
          <div className="bg-surface-container-lowest rounded-xl p-space-xl shadow-xs flex flex-col gap-space-md border border-surface-container-high/40">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-space-sm">
                <span className="material-symbols-outlined text-primary text-[20px]">assignment_turned_in</span>
                <h2 className="font-headline-md text-headline-md text-on-surface font-semibold">Investigation Summary</h2>
              </div>
            </div>

            <div className="bg-surface-container-low rounded-lg p-space-lg border border-surface-container flex flex-col gap-2">
              {hasRealInvestigation ? (() => {
                const cleanedHypothesis = rank1?.hypothesis
                  ? stripInlineEvidenceIds(rank1.hypothesis)
                  : 'No hypotheses returned';
                const cleanedRationale = rank1?.rationale && rank1.rationale !== '—'
                  ? stripInlineEvidenceIds(rank1.rationale)
                  : null;
                return (
                  <>
                    <div className="flex flex-col gap-1">
                      <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-bold">
                        Top Hypothesis
                      </span>
                      <p className="font-headline-sm text-sm text-primary font-semibold leading-snug break-words">
                        {cleanedHypothesis}
                      </p>
                    </div>
                    {cleanedRationale && (
                      <p className="font-body-sm text-xs sm:text-sm text-on-surface-variant leading-relaxed break-words">
                        {cleanedRationale}
                      </p>
                    )}
                  </>
                );
              })() : (
                <p className="font-body-md text-body-md text-on-surface-variant">—</p>
              )}
            </div>

            {/* Telemetry Breakdown Sub-panel */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-space-md pt-space-xs">
              <div className="flex flex-col gap-0.5">
                <span className="font-label-sm text-label-sm text-on-surface-variant uppercase font-bold">SERVICE TARGET</span>
                <span className="font-headline-sm text-sm text-on-surface font-bold">{service}</span>
                <span className="font-body-sm text-xs text-on-surface-variant mt-0.5">
                  {incident?.environment ? `Env: ${incident.environment}` : '—'}
                </span>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="font-label-sm text-label-sm text-on-surface-variant uppercase font-bold">TRIGGER EVENT</span>
                <span className="font-headline-sm text-sm text-on-surface font-bold">
                  —
                </span>
                <span className="font-body-sm text-xs text-on-surface-variant mt-0.5">
                  —
                </span>
              </div>

              <div className="flex flex-col gap-0.5">
                <span className="font-label-sm text-label-sm text-on-surface-variant uppercase font-bold">CONTRADICTIONS</span>
                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  {hasRealInvestigation ? (
                    rank1?.contradictory_evidence_ids.length > 0 ? (
                      rank1.contradictory_evidence_ids.map((evId) => (
                        <EvidenceChip
                          key={evId}
                          id={evId}
                          evidenceIndex={evidenceIndex}
                          onOpen={onViewEvidence}
                        />
                      ))
                    ) : (
                      <span className="font-headline-sm text-sm text-on-surface font-bold">None</span>
                    )
                  ) : (
                    <span className="font-headline-sm text-sm text-on-surface font-bold">—</span>
                  )}
                </div>
                <span className="font-body-sm text-xs text-on-surface-variant mt-0.5">
                  {hasRealInvestigation
                    ? `${rank1?.contradictory_evidence_ids.length || 0} contradictions recorded`
                    : '—'}
                </span>
              </div>
            </div>
          </div>

          {/* Card: Key Evidence */}
          <div className="bg-surface-container-lowest rounded-xl p-space-xl shadow-xs flex flex-col gap-space-md border border-surface-container-high/40">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-space-sm">
                <span className="material-symbols-outlined text-primary text-[20px]">fact_check</span>
                <h3 className="font-headline-md text-headline-md text-on-surface font-semibold">Key Evidence</h3>
              </div>
              <span className="font-label-sm text-label-sm text-on-surface-variant font-medium">
                {hasRealInvestigation ? `${rank1?.supporting_evidence_ids.length || 0} Signals Linked` : '—'}
              </span>
            </div>

            {/* Real Supporting & Contradictory Evidence Rows */}
            {hasRealInvestigation ? (
              <div className="flex flex-col gap-space-sm">
                <div className="flex flex-col gap-space-xs">
                  {rank1?.supporting_evidence_ids.length > 0 ? (
                    rank1.supporting_evidence_ids.map((evId) => {
                      const trimmedId = String(evId).trim();
                      const row = evidenceIndex.get(trimmedId);
                      return (
                        <div
                          key={trimmedId}
                          onClick={() => row && onViewEvidence && onViewEvidence(trimmedId)}
                          className={`group flex flex-col sm:flex-row items-start sm:items-center justify-between p-space-md rounded-xl shadow-xs transition-all border gap-space-xs sm:gap-space-sm ${
                            row
                              ? 'border-surface-container-high/40 bg-surface-container-lowest hover:border-surface-container-high cursor-pointer'
                              : 'border-rose-200/80 bg-rose-50/40'
                          }`}
                        >
                          <div className="flex flex-wrap sm:flex-nowrap items-center gap-space-xs sm:gap-space-sm min-w-0 pr-space-xs flex-1">
                            <div className="flex items-center gap-space-xs shrink-0">
                              <span
                                className={`font-code-sm text-code-sm font-semibold px-2 py-1 rounded border whitespace-nowrap sm:min-w-[148px] text-center ${
                                  row
                                    ? 'text-primary bg-blue-50 border-blue-100/60'
                                    : 'text-rose-800 bg-rose-50 border-rose-300/80'
                                }`}
                              >
                                {trimmedId}
                              </span>
                              {row && (
                                <span className="font-label-sm text-label-sm px-2 py-0.5 rounded-full font-semibold bg-surface-container text-primary capitalize whitespace-nowrap sm:w-[92px] text-center">
                                  {getEvidenceLabel(row.source_type)}
                                </span>
                              )}
                            </div>
                            <div className="flex flex-col min-w-0 flex-1">
                              {row ? (
                                <span className="font-headline-sm text-headline-sm text-on-surface truncate font-semibold">
                                  {row.service || '—'}
                                </span>
                              ) : (
                                <span className="font-body-sm text-xs text-rose-700 italic">
                                  Evidence not found
                                </span>
                              )}
                            </div>
                          </div>

                          {row && (
                            <div className="flex items-center justify-between sm:justify-end gap-space-xs sm:gap-space-sm shrink-0 w-full sm:w-auto pt-1.5 sm:pt-0 border-t sm:border-t-0 border-surface-container-high/30">
                              <span className="font-code-sm text-code-sm text-on-surface-variant leading-tight tracking-tight whitespace-nowrap">
                                {row.event_timestamp ? formatUtcDateTime(row.event_timestamp) : '—'}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (onViewEvidence) onViewEvidence(trimmedId);
                                }}
                                className="px-3.5 py-1.5 rounded-lg font-label-md text-label-md transition-all font-semibold cursor-pointer bg-surface-container-low text-on-surface hover:bg-surface-container border border-surface-container-high/50"
                              >
                                Inspect
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  ) : (
                    <div className="text-xs text-on-surface-variant italic py-2">
                      No supporting evidence IDs linked to rank #1 hypothesis.
                    </div>
                  )}
                </div>

                {rank1?.contradictory_evidence_ids?.length > 0 && (
                  <div className="pt-2 border-t border-surface-container-high/40 flex flex-col gap-1.5">
                    <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-bold">
                      Contradictory Evidence
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {rank1.contradictory_evidence_ids.map((evId) => (
                        <EvidenceChip
                          key={`contra-${evId}`}
                          id={evId}
                          evidenceIndex={evidenceIndex}
                          onOpen={onViewEvidence}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-on-surface-variant italic py-2">—</div>
            )}
          </div>

          {/* Remediation Plan Box (Suggestions for human review only, no autonomous remediation) */}
          <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-xs flex flex-col gap-space-sm border border-surface-container-high/40">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-space-md min-w-0">
                <div className="w-8 h-8 rounded-full bg-blue-50 text-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[20px]">build</span>
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="font-headline-sm text-headline-sm text-on-surface font-semibold">
                    Remediation Plan
                  </span>
                  <span className="text-[11px] text-on-surface-variant font-medium">
                    Suggestions for human review only — no autonomous remediation is performed.
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {hasRealInvestigation && typeof rank1Plan?.human_approval_required === 'boolean' && (
                  <span
                    className={`text-xs font-semibold px-2.5 py-1 rounded-full border whitespace-nowrap ${
                      rank1Plan.human_approval_required
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}
                  >
                    {rank1Plan.human_approval_required ? 'Human approval required' : 'Approval optional'}
                  </span>
                )}
                <span className={`text-xs font-semibold px-3 py-1 rounded-full ${
                  latestSubmittedReview?.decision === 'accept'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : latestSubmittedReview?.decision === 'reject'
                    ? 'bg-rose-50 text-rose-800 border border-rose-200'
                    : latestSubmittedReview?.decision === 'request_more'
                    ? 'bg-amber-50 text-amber-800 border border-amber-200'
                    : 'text-on-surface-variant bg-surface-container'
                }`}>
                  {latestSubmittedReview?.decision === 'accept'
                    ? 'Accepted'
                    : latestSubmittedReview?.decision === 'reject'
                    ? 'Rejected'
                    : latestSubmittedReview?.decision === 'request_more'
                    ? 'More Evidence Requested'
                    : 'Pending Review'}
                </span>
              </div>
            </div>

            {hasRealInvestigation && rank1Plan ? (
              <div className="flex flex-col gap-space-xs pt-2 border-t border-surface-container-high/40 text-sm">
                {rank1Plan.proposed_fix && (
                  <div className="flex flex-col gap-1 min-w-0">
                    <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                      Proposed fix
                    </span>
                    <ul className="flex flex-col gap-1 pl-1">
                      {rank1Plan.proposed_fix
                        .split(/\r?\n/)
                        .map((line) => line.replace(/^\s*[-*•]\s+/, '').trim())
                        .filter(Boolean)
                        .map((line, idx) => (
                          <li key={idx} className="text-xs text-on-surface break-words flex items-start gap-1.5 min-w-0 leading-relaxed">
                            <span className="material-symbols-outlined text-[15px] text-primary shrink-0 mt-0.5">
                              build_circle
                            </span>
                            <span className="break-words min-w-0">{line}</span>
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
                {rank1Plan.post_fix_verification.length > 0 && (
                  <div className="flex flex-col gap-1 min-w-0 pt-1">
                    <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                      Verification steps
                    </span>
                    <ul className="flex flex-col gap-1 pl-1">
                      {rank1Plan.post_fix_verification.map((step, idx) => (
                        <li key={idx} className="text-xs text-on-surface break-words flex items-start gap-1.5 min-w-0">
                          <span className="material-symbols-outlined text-[14px] text-emerald-600 shrink-0 mt-0.5">check_circle</span>
                          <span className="break-words min-w-0">{step}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {rank1Plan.rollback_considerations.length > 0 && (
                  <div className="flex flex-col gap-1 min-w-0 pt-1">
                    <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                      Rollback considerations
                    </span>
                    <ul className="flex flex-col gap-1 pl-1">
                      {rank1Plan.rollback_considerations.map((item, idx) => (
                        <li key={idx} className="text-xs text-on-surface break-words flex items-start gap-1.5 min-w-0">
                          <span className="material-symbols-outlined text-[14px] text-amber-600 shrink-0 mt-0.5">undo</span>
                          <span className="break-words min-w-0">{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <span className="font-body-sm text-body-sm text-on-surface-variant">—</span>
            )}
          </div>

        </div>

        {/* RIGHT COLUMN: Validation Panel + Decision Engine Panel */}
        <div className="lg:col-span-5 flex flex-col gap-space-lg">
          {/* Validation Panel ABOVE the decision form (reuses App.tsx validation state, no new fetch) */}
          {(() => {
            const isForHypothesisOne = (item) => {
              if (item === null || item === undefined) return false;
              if (typeof item === 'object') {
                const rankVal = item.rank ?? item.affected_hypothesis_rank ?? item.hypothesis_rank;
                if (rankVal !== undefined && rankVal !== null && String(rankVal).trim() !== '') {
                  return Number(rankVal) === 1;
                }
                const textFields = [item.claim, item.description, item.message, item.hypothesis, item.assessment]
                  .filter((v) => typeof v === 'string')
                  .join(' ');
                if (/\b(?:hypothesis\s*#?|h#)\s*(?:[2-9]|\d{2,})\b/i.test(textFields)) {
                  return false;
                }
                return true;
              }
              if (typeof item === 'string') {
                if (/\b(?:hypothesis\s*#?|h#)\s*(?:[2-9]|\d{2,})\b/i.test(item)) {
                  return false;
                }
                return true;
              }
              return true;
            };

            const unsupportedList = parseJsonbField(validationDetails?.unsupported_claims, null);
            const contradictionsList = parseJsonbField(validationDetails?.contradictions, null);
            const missingInfoList = parseJsonbField(validationDetails?.missing_information, null);

            const unsupItems = Array.isArray(unsupportedList)
              ? unsupportedList.filter(isForHypothesisOne)
              : [];
            const contrItems = Array.isArray(contradictionsList)
              ? contradictionsList.filter(isForHypothesisOne)
              : [];
            const missItems = Array.isArray(missingInfoList)
              ? missingInfoList.filter(isForHypothesisOne)
              : [];

            return (
              <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-xs flex flex-col gap-3 border border-surface-container-high/40">
                <div className="flex items-center justify-between gap-2 flex-wrap pb-2 border-b border-surface-container-high/40">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="material-symbols-outlined text-primary text-[20px]">verified_user</span>
                    <h2 className="font-headline-sm text-sm text-on-surface font-semibold">
                      Validation Summary
                    </h2>
                    <span className="inline-flex items-center px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[11px] font-semibold">
                      Hypothesis #1
                    </span>
                  </div>
                  <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${validationGate.badgeClass}`}>
                    <span
                      className="material-symbols-outlined text-[14px]"
                      style={{ fontVariationSettings: "'FILL' 1" }}
                    >
                      {validationGate.badgeIcon}
                    </span>
                    <span>{validationGate.badgeLabel}</span>
                  </span>
                </div>

                {validationLoadError && (
                  <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                    <span className="material-symbols-outlined text-[16px] text-rose-600 shrink-0 mt-0.5">error</span>
                    <span>
                      {validationLoadError?.message || String(validationLoadError)}
                      {validationLoadError?.hint ? ` ${validationLoadError.hint}` : ''}
                    </span>
                  </div>
                )}

                {!validationDetails && !validationLoadError && (
                  <div className="p-2.5 rounded-lg bg-surface-container-low border border-surface-container text-xs text-on-surface-variant">
                    Validation record not available
                  </div>
                )}

                {validationDetails && (
                  <>
                    {validationDetails.human_review_required === true && (
                      <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
                        <span
                          className="material-symbols-outlined text-[16px] text-amber-700 shrink-0 mt-0.5"
                          style={{ fontVariationSettings: "'FILL' 1" }}
                        >
                          warning
                        </span>
                        <span className="font-medium leading-relaxed">
                          Human review required before this RCA is accepted. No automated remediation is performed.
                        </span>
                      </div>
                    )}

                    {/* Compact List 1: Unsupported Claims */}
                    <div className="flex flex-col gap-1 text-xs">
                      <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-bold">
                        Unsupported Claims ({unsupItems.length})
                      </span>
                      {!Array.isArray(unsupportedList) && isNonEmptyJsonb(unsupportedList) ? (
                        <DefensiveJsonbValue value={unsupportedList} emptyText="None reported" />
                      ) : unsupItems.length === 0 ? (
                        <span className="text-on-surface-variant italic">None reported</span>
                      ) : (
                        <ul className="flex flex-col gap-1.5">
                          {unsupItems.map((item, idx) => {
                            const itemEvIds = Array.isArray(item?.evidence_ids) ? item.evidence_ids : [];
                            return (
                              <li key={idx} className="p-2 rounded-lg bg-amber-50/40 border border-amber-200/80 flex flex-col gap-1">
                                <div className="flex items-start gap-1.5 flex-wrap">
                                  <span className="text-on-surface leading-relaxed">
                                    {typeof item === 'string'
                                      ? renderTextWithEvidenceChips(item)
                                      : renderTextWithEvidenceChips(item?.claim || '') || JSON.stringify(item)}
                                  </span>
                                </div>
                                {itemEvIds.length > 0 && (
                                  <div className="flex items-center gap-1 flex-wrap">
                                    {itemEvIds.map((evId) => (
                                      <EvidenceChip key={evId} id={evId} evidenceIndex={evidenceIndex} onOpen={onViewEvidence} />
                                    ))}
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>

                    {/* Compact List 2: Contradictions */}
                    <div className="flex flex-col gap-1 text-xs pt-1 border-t border-surface-container-high/30">
                      <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-bold">
                        Contradictions ({contrItems.length})
                      </span>
                      {!Array.isArray(contradictionsList) && isNonEmptyJsonb(contradictionsList) ? (
                        <DefensiveJsonbValue value={contradictionsList} emptyText="None reported" />
                      ) : contrItems.length === 0 ? (
                        <span className="text-on-surface-variant italic">None reported</span>
                      ) : (
                        <ul className="flex flex-col gap-1.5">
                          {contrItems.map((item, idx) => {
                            const evIds = Array.isArray(item?.evidence_ids) ? item.evidence_ids : [];
                            return (
                              <li key={idx} className="p-2 rounded-lg bg-surface-container-low border border-surface-container flex flex-col gap-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {item?.rank != null && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[10px] font-semibold">
                                      H#{item.rank}
                                    </span>
                                  )}
                                  {item?.assessment && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                      {item.assessment}
                                    </span>
                                  )}
                                </div>
                                {evIds.length > 0 && (
                                  <div className="flex items-center gap-1 flex-wrap">
                                    {evIds.map((evId) => (
                                      <EvidenceChip
                                        key={evId}
                                        id={evId}
                                        evidenceIndex={evidenceIndex}
                                        onOpen={onViewEvidence}
                                      />
                                    ))}
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>

                    {/* Compact List 3: Missing Information */}
                    <div className="flex flex-col gap-1 text-xs pt-1 border-t border-surface-container-high/30">
                      <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-bold">
                        Missing Information ({missItems.length})
                      </span>
                      {!Array.isArray(missingInfoList) && isNonEmptyJsonb(missingInfoList) ? (
                        <DefensiveJsonbValue value={missingInfoList} emptyText="None reported" />
                      ) : missItems.length === 0 ? (
                        <span className="text-on-surface-variant italic">None reported</span>
                      ) : (
                        <ul className="flex flex-col gap-1">
                          {missItems.map((item, idx) => (
                            <li key={idx} className="flex items-start gap-1.5 text-on-surface leading-relaxed">
                              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0 mt-1.5" />
                              <span>
                                {typeof item === 'string'
                                  ? renderTextWithEvidenceChips(item)
                                  : JSON.stringify(item)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </>
                )}
              </div>
            );
          })()}

          {/* Latest Submitted Review Status Card (if review exists) */}
          {latestSubmittedReview && (
            <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-xs flex flex-col gap-space-sm border border-emerald-200 bg-emerald-50/30">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="material-symbols-outlined text-emerald-600 text-[20px]">verified</span>
                  <span className="font-headline-sm text-headline-sm text-on-surface font-semibold">
                    Current Review Decision
                  </span>
                </div>
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold uppercase ${
                  latestSubmittedReview.decision === 'accept'
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                    : latestSubmittedReview.decision === 'reject'
                    ? 'bg-rose-100 text-rose-800 border border-rose-300'
                    : 'bg-amber-100 text-amber-800 border border-amber-300'
                }`}>
                  {latestSubmittedReview.decision === 'accept' ? 'Accepted' : latestSubmittedReview.decision === 'reject' ? 'Rejected' : 'More Evidence Requested'}
                </span>
              </div>
              <div className="flex flex-col gap-1 text-xs text-on-surface-variant font-body-sm pt-1">
                <div className="flex items-center justify-between">
                  <span>Reviewer: <strong className="text-on-surface font-semibold">{latestSubmittedReview.reviewer_name || 'Ayswarya'}</strong></span>
                  <span>{latestSubmittedReview.created_at ? formatUtcDateTime(latestSubmittedReview.created_at) : 'Just now'}</span>
                </div>
                {latestSubmittedReview.comments && (
                  <p className="mt-1 p-2 rounded bg-surface-container-low text-on-surface italic break-words border border-surface-container">
                    "{latestSubmittedReview.comments}"
                  </p>
                )}
              </div>
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="bg-surface-container-lowest rounded-xl p-space-xl shadow-xs flex flex-col gap-space-xl border border-surface-container-high/40"
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-space-xs">
              <div className="flex items-center gap-space-sm">
                <span className="material-symbols-outlined text-primary text-[20px]">how_to_reg</span>
                <h2 className="font-headline-md text-headline-md text-on-surface font-semibold">
                  {latestSubmittedReview ? 'Update Decision' : 'Your Decision'}
                </h2>
              </div>
              <span className="font-label-sm text-label-sm text-on-surface-variant">Required</span>
            </div>

            {/* Error Banners */}
            {submitError && (
              <div className="p-space-md rounded-lg bg-error-container/40 border border-error/40 text-error flex items-start gap-2 text-xs font-body-sm">
                <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">error</span>
                <div className="flex flex-col gap-0.5">
                  <span className="font-semibold">Review could not be saved:</span>
                  <span>{submitError}</span>
                </div>
              </div>
            )}

            {validationError && (
              <div className="p-space-sm rounded-lg bg-amber-50 border border-amber-200 text-amber-900 flex items-center gap-2 text-xs font-body-sm">
                <span className="material-symbols-outlined text-[16px] text-amber-700 shrink-0">warning</span>
                <span>{validationError}</span>
              </div>
            )}

            {/* Decision Radio Action Options */}
            <div className="flex flex-col gap-space-md">
              {/* Option 1: Accept */}
              <div>
                <label
                  onClick={() => {
                    if (validationGate.canSelectAccept) {
                      setSelectedDecision('accept');
                      setValidationError(null);
                    }
                  }}
                  className={`relative flex items-start gap-space-md p-space-md rounded-xl transition-all border ${
                    !validationGate.canSelectAccept
                      ? 'opacity-60 cursor-not-allowed bg-surface-container-low/50 border-surface-container-high/40'
                      : selectedDecision === 'accept'
                      ? 'bg-blue-50/60 border-primary shadow-xs cursor-pointer'
                      : 'bg-surface-container-lowest border-surface-container-high/60 hover:bg-surface-container-low cursor-pointer'
                  }`}
                >
                  <input
                    type="radio"
                    name="rca_decision"
                    value="accept"
                    disabled={!validationGate.canSelectAccept}
                    checked={selectedDecision === 'accept'}
                    onChange={() => {
                      if (validationGate.canSelectAccept) {
                        setSelectedDecision('accept');
                        setValidationError(null);
                      }
                    }}
                    className="sr-only"
                  />
                  <div
                    className={`w-5 h-5 rounded-full mt-0.5 flex items-center justify-center shrink-0 border ${
                      selectedDecision === 'accept'
                        ? 'border-primary bg-primary text-on-primary'
                        : 'border-outline-variant bg-white'
                    }`}
                  >
                    {selectedDecision === 'accept' && <span className="w-2 h-2 rounded-full bg-white"></span>}
                  </div>
                  <div className="flex flex-col">
                    <span
                      className={`font-headline-sm text-headline-sm ${
                        selectedDecision === 'accept' ? 'text-primary font-bold' : 'text-on-surface'
                      }`}
                    >
                      Accept – Confirm root cause
                    </span>
                    <span className="font-body-sm text-body-sm text-on-surface-variant mt-0.5">
                      Confirms the root cause. No automated remediation is performed.
                    </span>
                  </div>
                </label>

                {!validationGate.canSelectAccept && (
                  <p className="text-[11px] text-rose-700 font-medium mt-1 px-1 flex items-center gap-1">
                    <span className="material-symbols-outlined text-[14px]">block</span>
                    <span>Accept is disabled: validation did not pass.</span>
                  </p>
                )}

                {validationGate.canSelectAccept && validationGate.requiresWarningAck && (
                  <label className="mt-2 p-2.5 rounded-lg bg-amber-50/80 border border-amber-200 flex items-center gap-2 text-xs text-amber-950 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={reviewedFindingsAck}
                      onChange={(e) => {
                        setReviewedFindingsAck(e.target.checked);
                        if (e.target.checked && validationError) {
                          setValidationError(null);
                        }
                      }}
                      className="rounded border-amber-400 text-primary focus:ring-primary cursor-pointer"
                    />
                    <span className="font-medium">I reviewed the validation findings</span>
                  </label>
                )}
              </div>

              {/* Option 2: Reject */}
              <label
                onClick={() => {
                  setSelectedDecision('reject');
                  setValidationError(null);
                }}
                className={`relative flex items-start gap-space-md p-space-md rounded-xl transition-all cursor-pointer border ${
                  selectedDecision === 'reject'
                    ? 'bg-blue-50/60 border-primary shadow-xs'
                    : 'bg-surface-container-lowest border-surface-container-high/60 hover:bg-surface-container-low'
                }`}
              >
                <input
                  type="radio"
                  name="rca_decision"
                  value="reject"
                  checked={selectedDecision === 'reject'}
                  onChange={() => {
                    setSelectedDecision('reject');
                    setValidationError(null);
                  }}
                  className="sr-only"
                />
                <div
                  className={`w-5 h-5 rounded-full mt-0.5 flex items-center justify-center shrink-0 border ${
                    selectedDecision === 'reject'
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-outline-variant bg-white'
                  }`}
                >
                  {selectedDecision === 'reject' && <span className="w-2 h-2 rounded-full bg-white"></span>}
                </div>
                <div className="flex flex-col">
                  <span
                    className={`font-headline-sm text-headline-sm ${
                      selectedDecision === 'reject' ? 'text-primary font-bold' : 'text-on-surface'
                    }`}
                  >
                    Reject – Needs more investigation
                  </span>
                  <span className="font-body-sm text-body-sm text-on-surface-variant mt-0.5">
                    Re-runs diagnostic causal evaluation across downstream trace nodes.
                  </span>
                </div>
              </label>

              {/* Option 3: Request More Evidence */}
              <label
                onClick={() => {
                  setSelectedDecision('request_more');
                  setValidationError(null);
                }}
                className={`relative flex items-start gap-space-md p-space-md rounded-xl transition-all cursor-pointer border ${
                  selectedDecision === 'request_more'
                    ? 'bg-blue-50/60 border-primary shadow-xs'
                    : 'bg-surface-container-lowest border-surface-container-high/60 hover:bg-surface-container-low'
                }`}
              >
                <input
                  type="radio"
                  name="rca_decision"
                  value="request_more"
                  checked={selectedDecision === 'request_more'}
                  onChange={() => {
                    setSelectedDecision('request_more');
                    setValidationError(null);
                  }}
                  className="sr-only"
                />
                <div
                  className={`w-5 h-5 rounded-full mt-0.5 flex items-center justify-center shrink-0 border ${
                    selectedDecision === 'request_more'
                      ? 'border-primary bg-primary text-on-primary'
                      : 'border-outline-variant bg-white'
                  }`}
                >
                  {selectedDecision === 'request_more' && <span className="w-2 h-2 rounded-full bg-white"></span>}
                </div>
                <div className="flex flex-col">
                  <span
                    className={`font-headline-sm text-headline-sm ${
                      selectedDecision === 'request_more' ? 'text-primary font-bold' : 'text-on-surface'
                    }`}
                  >
                    Request More Evidence
                  </span>
                  <span className="font-body-sm text-body-sm text-on-surface-variant mt-0.5">
                    Ingests deep telemetry logs and container metrics for further analysis.
                  </span>
                </div>
              </label>
            </div>

            {/* Comments Field */}
            <div className="flex flex-col gap-space-xs">
              <label className="font-headline-sm text-headline-sm text-on-surface flex items-center justify-between" htmlFor="review-comments">
                <span>
                  Comments {selectedDecision === 'accept' ? '(Optional)' : '(Required)'}
                </span>
                {(selectedDecision === 'reject' || selectedDecision === 'request_more') && (
                  <span className="text-xs font-semibold text-amber-700">Required</span>
                )}
              </label>
              <textarea
                id="review-comments"
                value={comments}
                onChange={(e) => {
                  setComments(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                rows={4}
                placeholder={
                  selectedDecision === 'accept'
                    ? 'Add comments or review notes (optional)...'
                    : 'Provide rationale or specifics on what evidence or verification is missing (required)...'
                }
                className="w-full bg-surface-container-low rounded-lg p-space-md text-on-surface placeholder:text-outline font-body-md text-body-md focus:bg-surface-container-lowest focus:ring-1 focus:ring-primary focus:outline-none transition-all resize-none border border-surface-container-high/60"
              />
            </div>

            {/* Action Footer Buttons */}
            <div className="flex items-center justify-between gap-space-md pt-space-xs">
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center justify-center gap-space-xs px-space-lg py-space-sm rounded-lg bg-surface-container-lowest hover:bg-surface-container-low text-on-surface font-headline-sm text-headline-sm transition-all cursor-pointer border border-surface-container-high/60"
              >
                <span>Back</span>
              </button>

              <button
                type="submit"
                disabled={isSubmitting}
                className="flex-1 inline-flex items-center justify-center gap-space-xs px-space-lg py-space-sm rounded-lg bg-primary hover:bg-primary-container text-on-primary font-headline-sm text-headline-sm shadow-xs transition-all cursor-pointer disabled:opacity-70 font-semibold"
              >
                {isSubmitting ? (
                  <>
                    <span className="inline-block w-4 h-4 border-2 border-on-primary border-t-transparent rounded-full animate-spin"></span>
                    <span>Recording Decision...</span>
                  </>
                ) : (
                  <>
                    <span className="material-symbols-outlined text-[18px]">check</span>
                    <span>Submit Decision</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Review History Accordion / List */}
          {reviewHistory.length > 0 && (
            <div className="bg-surface-container-lowest rounded-xl p-space-lg shadow-xs flex flex-col gap-space-sm border border-surface-container-high/40">
              <div className="flex items-center justify-between pb-1 border-b border-surface-container-high/50">
                <div className="flex items-center gap-1.5 font-headline-sm text-sm text-on-surface font-semibold">
                  <span className="material-symbols-outlined text-[18px] text-primary">history</span>
                  <span>Review History ({reviewHistory.length})</span>
                </div>
                <span className="text-[11px] text-on-surface-variant">Newest first</span>
              </div>
              <div className="flex flex-col gap-2 max-h-56 overflow-y-auto pr-1">
                {reviewHistory.map((r, i) => (
                  <div key={r.id || i} className="p-2 rounded-lg bg-surface-container-low text-xs border border-surface-container flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <span className={`px-2 py-0.5 rounded font-bold uppercase text-[10px] ${
                        r.decision === 'accept'
                          ? 'bg-emerald-100 text-emerald-800'
                          : r.decision === 'reject'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}>
                        {r.decision}
                      </span>
                      <span className="text-on-surface-variant font-code-sm text-[10px]">
                        {r.created_at ? formatUtcDateTime(r.created_at) : '—'}
                      </span>
                    </div>
                    <div className="text-on-surface font-medium">
                      Reviewer: {r.reviewer_name || 'Ayswarya'}
                    </div>
                    {r.comments && (
                      <p className="text-on-surface-variant italic break-words">
                        "{r.comments}"
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
