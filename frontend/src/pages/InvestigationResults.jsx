import React, { useState, useEffect, useMemo } from 'react';
import EvidenceChip from '../components/EvidenceChip';
import { DefensiveJsonbValue, InvestigationErrorsBanner } from '../components/ValidationDetailsPanel';
import { splitCitations, statusTone, validateOutput, parseJsonbField, isNonEmptyJsonb, getConfidenceMeta } from '../services/hypothesisUtils';
import { fetchEvidenceSummary } from '../services/evidenceService';
import { getValidationByInvestigation } from '../services/validationService';
import { mapValidationStatusBadge, detectInvalidEvidenceIds } from '../services/validationDisplayUtils';
import { formatUtcDateTime } from './IncidentSelection';
import { getEvidenceLabel } from '../services/evidenceLabels';

/**
 * Format milliseconds into clean human-readable duration (e.g. "1 min 12 s" or "45 s")
 * Never returns "~ 2 min".
 */
function formatDuration(ms) {
  if (typeof ms !== 'number' || ms <= 0) return null;
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) {
    return `${totalSeconds} s`;
  }
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins} min ${secs} s`;
}

export default function InvestigationResults({
  incident,
  investigationState,
  investigationOutput,
  hypotheses: rawHypotheses,
  hypothesesError,
  evidenceIndex: rawEvidenceIndex,
  canonicalEvidence: rawCanonicalEvidence,
  durationMs,
  latestReview,
  validationErrors: propValidationErrors = null,
  validationErrorsError: propValidationErrorsError = null,
  onProceedToHumanReview,
  onViewEvidence,
  onExportReport
}) {
  const hypotheses = Array.isArray(rawHypotheses) ? rawHypotheses : [];
  const evidenceIndex = rawEvidenceIndex || new Map();
  const canonicalEvidence = Array.isArray(rawCanonicalEvidence) ? rawCanonicalEvidence : [];
  const [activeTab, setActiveTab] = useState('rca');
  const [expandedHypotheses, setExpandedHypotheses] = useState({});
  const [expandedChecks, setExpandedChecks] = useState({});
  const [evidenceSummary, setEvidenceSummary] = useState({ total: 0, bySourceType: {} });
  const [evidenceSummaryError, setEvidenceSummaryError] = useState(null);
  const [validationDetails, setValidationDetails] = useState(propValidationErrors || null);
  const [loadingValidation, setLoadingValidation] = useState(false);
  const [validationLoadError, setValidationLoadError] = useState(propValidationErrorsError || null);

  const incidentId = incident?.incident_id || '—';
  const validationStatus =
    validationDetails?.overall_validation_status ||
    investigationOutput?.validation_status ||
    investigationState?.validationStatus ||
    null;
  const investigationId = investigationOutput?.investigation_id || investigationState?.investigationId || null;

  // Determine whether an investigation has been run
  const hasRealInvestigation = Boolean(investigationOutput);
  const hasRealHypotheses = hasRealInvestigation && Array.isArray(hypotheses) && hypotheses.length > 0;

  const effectiveIncidentId = incident?.incident_id || investigationOutput?.incident_id || null;

  useEffect(() => {
    setValidationDetails(propValidationErrors || null);
    setValidationLoadError(propValidationErrorsError || null);
    if (!investigationId) {
      setLoadingValidation(false);
      return;
    }
    if (propValidationErrors || propValidationErrorsError) {
      setLoadingValidation(false);
      return;
    }
    let isMounted = true;
    setLoadingValidation(true);
    getValidationByInvestigation(investigationId).then(({ data, error }) => {
      if (!isMounted) return;
      if (error) {
        setValidationLoadError(error);
        setValidationDetails(null);
      } else {
        setValidationDetails(data || null);
        setValidationLoadError(null);
      }
      setLoadingValidation(false);
    });
    return () => { isMounted = false; };
  }, [investigationId, propValidationErrors, propValidationErrorsError]);

  useEffect(() => {
    if (!effectiveIncidentId) {
      setEvidenceSummary({ total: 0, bySourceType: {} });
      setEvidenceSummaryError(null);
      return;
    }
    let isMounted = true;
    setEvidenceSummaryError(null);
    fetchEvidenceSummary(effectiveIncidentId).then(({ data, error }) => {
      if (!isMounted) return;
      if (error) {
        setEvidenceSummary({ total: 0, bySourceType: {} });
        setEvidenceSummaryError(error.message || 'Failed to load evidence summary');
      } else if (data) {
        setEvidenceSummary(data);
      }
    });
    return () => { isMounted = false; };
  }, [effectiveIncidentId]);

  // Dynamically compute evidence counts by source type from canonicalEvidence if present
  const computedSummary = useMemo(() => {
    if (canonicalEvidence && canonicalEvidence.length > 0) {
      const bySourceType = {};
      canonicalEvidence.forEach((row) => {
        const st = row.source_type || 'artifact';
        bySourceType[st] = (bySourceType[st] || 0) + 1;
      });
      return { total: canonicalEvidence.length, bySourceType };
    }
    return evidenceSummary;
  }, [canonicalEvidence, evidenceSummary]);

  const toggleExpand = (rank) => {
    setExpandedHypotheses(prev => ({ ...prev, [rank]: !prev[rank] }));
  };

  const parsedValidation = useMemo(() => {
    if (!validationDetails) return null;
    return {
      completeness: parseJsonbField(validationDetails.completeness_check, null),
      evidenceVal: parseJsonbField(validationDetails.evidence_validation, null),
      unsupported: parseJsonbField(validationDetails.unsupported_claims, null),
      contradictions: parseJsonbField(validationDetails.contradictions, null),
      missing: parseJsonbField(validationDetails.missing_information, null)
    };
  }, [validationDetails]);

  useEffect(() => {
    if (!parsedValidation) {
      setExpandedChecks({});
      return;
    }
    const compErrors = Array.isArray(parsedValidation.completeness?.errors) ? parsedValidation.completeness.errors : [];
    const compStatus = typeof parsedValidation.completeness?.status === 'string'
      ? parsedValidation.completeness.status.trim().toUpperCase()
      : '';
    const compHasIssues = compErrors.length > 0 || (Boolean(compStatus) && !['PASS', 'PASSED'].includes(compStatus));

    const evErrors = Array.isArray(parsedValidation.evidenceVal?.errors) ? parsedValidation.evidenceVal.errors : [];
    const evStatus = typeof parsedValidation.evidenceVal?.status === 'string'
      ? parsedValidation.evidenceVal.status.trim().toUpperCase()
      : '';
    const evHasIssues = evErrors.length > 0 || (Boolean(evStatus) && !['PASS', 'PASSED'].includes(evStatus));

    const unsupHasIssues = Array.isArray(parsedValidation.unsupported) && parsedValidation.unsupported.length > 0;
    const contrHasIssues = Array.isArray(parsedValidation.contradictions) && parsedValidation.contradictions.length > 0;
    const missHasIssues = Array.isArray(parsedValidation.missing) && parsedValidation.missing.length > 0;

    setExpandedChecks({
      completeness_check: compHasIssues,
      evidence_validation: evHasIssues,
      unsupported_claims: unsupHasIssues,
      contradictions: contrHasIssues,
      missing_information: missHasIssues
    });
  }, [parsedValidation]);

  const toggleCheckExpand = (key) => {
    setExpandedChecks(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const getSourceTypeIcon = (type) => {
    const map = {
      metric: 'monitoring',
      metrics: 'monitoring',
      log: 'description',
      logs: 'description',
      trace: 'account_tree',
      traces: 'account_tree',
      deployment: 'publish',
      deployments: 'publish',
      dependency: 'hub',
      dependencies: 'hub'
    };
    return map[String(type).toLowerCase()] || 'analytics';
  };

  // Real total evidence count
  const totalEvidenceCount = canonicalEvidence.length > 0 ? canonicalEvidence.length : computedSummary.total;

  // Rank 1 hypothesis remediation plan for the right-hand card
  const rank1RemediationPlan = hasRealHypotheses ? hypotheses[0]?.remediation_plan : null;

  // Render text containing [EV-...] citations as EvidenceChips
  const renderRichTextWithCitations = (text) => {
    const parts = splitCitations(text, evidenceIndex);
    return parts.map((part, i) => {
      if (part.type === 'evidence') {
        return (
          <span key={i} className="mx-1 inline-block align-middle">
            <EvidenceChip id={part.value} evidenceIndex={evidenceIndex} onOpen={onViewEvidence} />
          </span>
        );
      }
      return <span key={i}>{part.value}</span>;
    });
  };

  return (
    <div className="flex flex-col w-full">
      <div className="flex flex-col gap-space-xl max-w-6xl mx-auto w-full">
        {/* Top Banner matching approved Stitch screen with validation status & review chip */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-space-md bg-surface-container-lowest p-space-lg rounded-xl shadow-xs border border-surface-container-high/40">
          <div className="flex items-center gap-space-md">
            <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <span
                className="material-symbols-outlined text-[28px]"
                style={{ fontVariationSettings: "'FILL' 1" }}
              >
                check_circle
              </span>
            </div>
            <div className="flex flex-col">
              <h1 className="font-headline-lg text-headline-lg text-on-surface font-semibold">
                Investigation Complete!
              </h1>
              <p className="font-body-md text-body-md text-on-surface-variant mt-0.5">
                Here are the Root Cause Analysis results for {incidentId}
              </p>
            </div>
          </div>

          {/* Real Status Badge & Investigation ID */}
          {(validationStatus || investigationId || latestReview) && (
            <div className="flex flex-col sm:items-end gap-1 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-surface-container-high/60">
              <div className="flex items-center gap-2 flex-wrap">
                {/* Human Review Status Chip */}
                {(() => {
                  const decision = latestReview?.decision;
                  const chipText =
                    decision === 'accept'
                      ? 'Accepted'
                      : decision === 'reject'
                      ? 'Rejected'
                      : decision === 'request_more'
                      ? 'More evidence requested'
                      : 'Pending human review';
                  const chipClass =
                    decision === 'accept'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : decision === 'reject'
                      ? 'bg-rose-50 text-rose-800 border-rose-200'
                      : decision === 'request_more'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-slate-100 text-slate-700 border-slate-200';
                  return (
                    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border ${chipClass}`}>
                      <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                      Review: {chipText}
                    </span>
                  );
                })()}

                {(hasRealInvestigation || validationStatus) && (() => {
                  const tone = statusTone(validationStatus);
                  return (
                    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${tone.badgeClass}`}>
                      <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                      Validation: {validationStatus || '—'}
                    </span>
                  );
                })()}
              </div>
            </div>
          )}
        </div>

        {/* Investigation Errors Banner (shown only when investigation_outputs.errors is non-empty) */}
        <InvestigationErrorsBanner errors={investigationOutput?.errors} />

        {/* Horizontal 3-Tab Switch (RCA Analysis | Evidence Overview | Validation Results) */}
        <div className="flex items-center gap-6 sm:gap-8 bg-surface-container-lowest px-6 py-2.5 rounded-xl shadow-xs border border-surface-container-high/40 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('rca')}
            className={`group flex items-center gap-2 py-2 font-headline-sm text-headline-sm relative cursor-pointer whitespace-nowrap transition-colors ${
              activeTab === 'rca'
                ? 'text-primary-container font-semibold'
                : 'text-secondary hover:text-on-surface'
            }`}
          >
            <span
              className="material-symbols-outlined text-[18px]"
              style={{ fontVariationSettings: activeTab === 'rca' ? "'FILL' 1" : "'FILL' 0" }}
            >
              psychology
            </span>
            <span>RCA Analysis</span>
            {activeTab === 'rca' && (
              <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary-container rounded-full" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('evidence')}
            className={`group flex items-center gap-2 py-2 font-headline-sm text-headline-sm relative cursor-pointer whitespace-nowrap transition-colors ${
              activeTab === 'evidence'
                ? 'text-primary-container font-semibold'
                : 'text-secondary hover:text-on-surface'
            }`}
          >
            <span
              className="material-symbols-outlined text-[18px]"
              style={{ fontVariationSettings: activeTab === 'evidence' ? "'FILL' 1" : "'FILL' 0" }}
            >
              fact_check
            </span>
            <span>Evidence Overview</span>
            {activeTab === 'evidence' && (
              <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary-container rounded-full" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('validation')}
            className={`group flex items-center gap-2 py-2 font-headline-sm text-headline-sm relative cursor-pointer whitespace-nowrap transition-colors ${
              activeTab === 'validation'
                ? 'text-primary-container font-semibold'
                : 'text-secondary hover:text-on-surface'
            }`}
          >
            <span
              className="material-symbols-outlined text-[18px]"
              style={{ fontVariationSettings: activeTab === 'validation' ? "'FILL' 1" : "'FILL' 0" }}
            >
              verified
            </span>
            <span>Validation Results</span>
            {activeTab === 'validation' && (
              <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary-container rounded-full" />
            )}
          </button>
        </div>

        {/* TAB 1: RCA ANALYSIS */}
        {activeTab === 'rca' && (
          <>
        {/* Collapsible Data Checks Block */}
        {hasRealInvestigation && (() => {
          const { hardError, warnings, isPass } = validateOutput(investigationOutput, incident, canonicalEvidence);
          return (
            <div className="bg-surface-container-lowest p-space-md rounded-xl border border-surface-container-high/40 shadow-xs">
              <details className="group">
                <summary className="flex items-center justify-between cursor-pointer select-none font-headline-sm text-headline-sm text-on-surface">
                  <div className="flex items-center gap-space-xs">
                    <span className={`material-symbols-outlined text-[20px] ${hardError ? 'text-error' : warnings.length > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                      {hardError ? 'error' : warnings.length > 0 ? 'warning' : 'check_circle'}
                    </span>
                    <span>Data checks</span>
                    <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${hardError ? 'bg-error-container text-on-error-container' : warnings.length > 0 ? 'bg-amber-50 text-amber-800 border border-amber-200' : 'bg-emerald-50 text-emerald-800 border border-emerald-200'}`}>
                      {hardError ? '1 Error' : warnings.length > 0 ? `${warnings.length} Warning${warnings.length > 1 ? 's' : ''}` : 'Passed'}
                    </span>
                  </div>
                  <span className="material-symbols-outlined text-on-surface-variant group-open:rotate-180 transition-transform">
                    expand_more
                  </span>
                </summary>
                <div className="mt-space-md pt-space-sm border-t border-surface-container-high/40 flex flex-col gap-space-xs text-body-sm font-body-sm">
                  {hardError && (
                    <div className="p-space-xs bg-error-container/60 text-on-error-container rounded-lg font-semibold flex items-center gap-space-xs">
                      <span className="material-symbols-outlined text-[16px]">error</span>
                      <span className="break-words">{hardError}</span>
                    </div>
                  )}
                  {warnings.map((w, idx) => (
                    <div key={idx} className="p-space-xs bg-amber-50 text-amber-900 rounded-lg flex items-center gap-space-xs border border-amber-200">
                      <span className="material-symbols-outlined text-[16px] text-amber-700 shrink-0">warning</span>
                      <span className="break-words">{w}</span>
                    </div>
                  ))}
                  {isPass && (
                    <div className="p-space-xs bg-emerald-50 text-emerald-800 rounded-lg flex items-center gap-space-xs border border-emerald-200">
                      <span className="material-symbols-outlined text-[16px] text-emerald-600">check_circle</span>
                      <span>All checks passed</span>
                    </div>
                  )}
                </div>
              </details>
            </div>
          );
        })()}

        {/* 3 Key Metric Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-space-sm sm:gap-space-lg">
          {/* Card 1: Hypotheses Count */}
          <div className="flex items-center gap-space-md p-space-lg rounded-xl bg-surface-container-lowest shadow-xs border border-surface-container-high/40">
            <div className="w-11 h-11 rounded-lg bg-indigo-50 flex items-center justify-center text-primary-container shrink-0">
              <span className="material-symbols-outlined text-[24px]">lightbulb</span>
            </div>
            <div className="flex flex-col">
              <span className="font-headline-xl text-headline-xl text-on-surface font-bold">
                {hasRealInvestigation ? <span>{hypotheses.length}</span> : <span>—</span>}
              </span>
              <span className="font-label-sm text-[11px] text-on-surface-variant uppercase tracking-wider font-semibold">
                HYPOTHESES
              </span>
            </div>
          </div>

          {/* Card 2: Evidence Items (Real total from canonical_evidence) */}
          <div
            onClick={() => onViewEvidence && onViewEvidence()}
            className="flex items-center gap-space-md p-space-lg rounded-xl bg-surface-container-lowest shadow-xs border border-surface-container-high/40 cursor-pointer hover:border-primary/40 transition-colors"
          >
            <div className="w-11 h-11 rounded-lg bg-blue-50 flex items-center justify-center text-primary shrink-0">
              <span className="material-symbols-outlined text-[24px]">shield</span>
            </div>
            <div className="flex flex-col">
              <span className="font-headline-xl text-headline-xl text-on-surface font-bold">
                {totalEvidenceCount > 0 ? (
                  <span>{totalEvidenceCount}</span>
                ) : hasRealInvestigation ? (
                  <span>0</span>
                ) : (
                  <span>—</span>
                )}
              </span>
              <span className="font-label-sm text-[11px] text-on-surface-variant uppercase tracking-wider font-semibold">
                EVIDENCE ITEMS
              </span>
            </div>
          </div>

          {/* Card 3: Investigation Time (Real durationMs formatted e.g. "1 min 12 s") */}
          <div className="flex items-center gap-space-md p-space-lg rounded-xl bg-surface-container-lowest shadow-xs border border-surface-container-high/40">
            <div className="w-11 h-11 rounded-lg bg-slate-50 flex items-center justify-center text-secondary shrink-0">
              <span className="material-symbols-outlined text-[24px]">schedule</span>
            </div>
            <div className="flex flex-col">
              <span className="font-headline-xl text-headline-xl text-on-surface font-bold">
                {hasRealInvestigation && durationMs ? (
                  <span>{formatDuration(durationMs)}</span>
                ) : (
                  <span>—</span>
                )}
              </span>
              <span className="font-label-sm text-[11px] text-on-surface-variant uppercase tracking-wider font-semibold">
                INVESTIGATION TIME
              </span>
            </div>
          </div>
        </div>

        {/* Main Two-Column Analysis Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-space-xl items-start">
          {/* Left Column: Root Cause Hypotheses (8 cols) */}
          <div className="lg:col-span-8 flex flex-col gap-space-md">
            <div className="flex items-center justify-between px-space-xs mb-space-xs">
              <h2 className="font-headline-md text-headline-md text-on-surface flex items-center gap-space-sm font-semibold">
                <span>
                  {hasRealInvestigation
                    ? (hypotheses.length === 3
                        ? 'Top 3 Root Cause Hypotheses'
                        : `Top ${hypotheses.length} Root Cause Hypotheses`)
                    : 'Top 3 Root Cause Hypotheses'}
                </span>
                <span className="w-2 h-2 rounded-full bg-primary-container"></span>
              </h2>
            </div>

            {/* Error banner if hypotheses failed to parse as an array */}
            {hypothesesError && (
              <div className="p-space-lg rounded-xl bg-error-container/40 border border-error/30 text-error flex items-center gap-3">
                <span className="material-symbols-outlined text-[22px]">error</span>
                <span className="font-body-sm text-body-sm font-medium">
                  Failed to parse hypotheses: {hypothesesError}
                </span>
              </div>
            )}

            {/* Real Hypotheses Cards (Phase 3 Binding) */}
            {hasRealHypotheses ? (
              hypotheses.map((hyp) => {
                const isExpanded = Boolean(expandedHypotheses[hyp.rank]);
                const rankBg =
                  hyp.rank === 1 ? 'bg-primary' : hyp.rank === 2 ? 'bg-purple-600' : 'bg-indigo-600';
                const confidenceMeta = getConfidenceMeta(hyp.confidence);
                const plan = hyp.remediation_plan;

                return (
                  <div
                    key={hyp.rank}
                    className="bg-surface-container-lowest rounded-xl p-space-xl shadow-xs flex flex-col gap-space-md border border-surface-container-high/40"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-space-md">
                      <div className="flex items-start gap-space-md min-w-0 flex-1">
                        <div
                          className={`w-8 h-8 rounded-full ${rankBg} text-white font-headline-sm text-headline-sm flex items-center justify-center shrink-0 shadow-xs font-bold`}
                        >
                          {hyp.rank}
                        </div>
                        <div className="flex flex-col min-w-0 flex-1">
                          <h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold break-words">
                            {hyp.hypothesis}
                          </h3>
                        </div>
                      </div>

                      {/* Confidence percentage with tier badge and bar (>=70 High, 40-69 Medium, <40 Low; handles 0 and missing) */}
                      <div className="flex flex-col sm:items-end gap-1 shrink-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-label-sm text-label-sm text-on-surface-variant">
                            Confidence
                          </span>
                          <span
                            className={`font-label-md text-label-md px-2.5 py-0.5 rounded-full font-semibold border whitespace-nowrap ${confidenceMeta.badgeClass}`}
                            title={confidenceMeta.hasValue ? `${confidenceMeta.percentText} (${confidenceMeta.tier} confidence)` : 'Confidence not provided'}
                          >
                            {confidenceMeta.hasValue
                              ? `${confidenceMeta.percentText} · ${confidenceMeta.tier}`
                              : '—'}
                          </span>
                        </div>
                        <div
                          className="w-28 h-1.5 rounded-full bg-surface-container-high overflow-hidden"
                          role="progressbar"
                          aria-valuenow={confidenceMeta.hasValue ? confidenceMeta.value : 0}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`Hypothesis ${hyp.rank} confidence`}
                        >
                          <div
                            className={`h-full rounded-full transition-all ${confidenceMeta.barClass}`}
                            style={{ width: `${confidenceMeta.barWidth}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Evidence & Uncertainty Badges strip */}
                    <div className="flex flex-wrap items-center justify-between gap-space-sm pt-space-xs">
                      <div className="flex flex-wrap items-center gap-space-xs min-w-0">
                        {/* Supporting row */}
                        <div className="inline-flex items-center gap-1 font-code-sm text-code-sm px-2.5 py-1 rounded-md bg-blue-50 text-blue-900 font-medium border border-blue-100 flex-wrap">
                          <span className="text-blue-700 font-semibold mr-1">Supporting:</span>
                          {hyp.supporting_evidence_ids.length > 0 ? (
                            hyp.supporting_evidence_ids.map((evId) => (
                              <EvidenceChip
                                key={evId}
                                id={evId}
                                evidenceIndex={evidenceIndex}
                                onOpen={onViewEvidence}
                              />
                            ))
                          ) : (
                            <span className="text-on-surface-variant text-xs">None</span>
                          )}
                        </div>

                        {/* Contradictory row */}
                        <div className="inline-flex items-center gap-1 font-code-sm text-code-sm px-2.5 py-1 rounded-md bg-slate-100 text-slate-800 font-medium border border-slate-200 flex-wrap">
                          <span className="text-slate-600 font-semibold mr-1">Contradictory:</span>
                          {hyp.contradictory_evidence_ids.length > 0 ? (
                            hyp.contradictory_evidence_ids.map((evId) => (
                              <EvidenceChip
                                key={evId}
                                id={evId}
                                evidenceIndex={evidenceIndex}
                                onOpen={onViewEvidence}
                              />
                            ))
                          ) : (
                            <span className="text-on-surface-variant text-xs">None</span>
                          )}
                        </div>

                        {/* Uncertainty badge: "{n} limitations noted" in neutral badge style */}
                        <span className="font-label-sm text-label-sm px-2.5 py-1 rounded-md bg-surface-container text-on-surface-variant font-semibold border border-surface-container-high/60">
                          {hyp.uncertainty_and_limitations.length} limitation{hyp.uncertainty_and_limitations.length === 1 ? '' : 's'} noted
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleExpand(hyp.rank)}
                        className="inline-flex items-center gap-1 px-space-md py-1.5 rounded-lg bg-surface-container-low text-on-surface hover:bg-surface-container transition-colors font-label-md text-label-md cursor-pointer border border-surface-container-high/60 shrink-0 font-medium"
                      >
                        <span>{isExpanded ? 'Hide Details' : 'View Details'}</span>
                        <span
                          className={`material-symbols-outlined text-[16px] transition-transform ${
                            isExpanded ? 'rotate-180' : ''
                          }`}
                        >
                          expand_more
                        </span>
                      </button>
                    </div>

                    {/* Remediation Plan section (shown for every hypothesis when present) */}
                    {plan && (
                      <div className="pt-space-sm border-t border-surface-container-high/40 flex flex-col gap-space-sm bg-surface-container-low/40 p-space-md rounded-lg">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant font-bold flex items-center gap-1.5">
                            <span className="material-symbols-outlined text-[16px] text-primary">build</span>
                            <span>Remediation Plan</span>
                          </span>
                          {typeof plan.human_approval_required === 'boolean' && (
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap ${
                                plan.human_approval_required
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              <span className="material-symbols-outlined text-[14px]">
                                {plan.human_approval_required ? 'verified_user' : 'info'}
                              </span>
                              <span>
                                {plan.human_approval_required ? 'Human approval required' : 'Approval optional'}
                              </span>
                            </span>
                          )}
                        </div>

                        {plan.proposed_fix && (
                          <div className="flex flex-col gap-1 min-w-0">
                            <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                              Proposed fix
                            </span>
                            <ul className="flex flex-col gap-1 pl-1">
                              {plan.proposed_fix
                                .split(/\r?\n/)
                                .map((line) => line.replace(/^\s*[-*•]\s+/, '').trim())
                                .filter(Boolean)
                                .map((line, idx) => (
                                  <li key={idx} className="flex items-start gap-2 text-sm text-on-surface min-w-0">
                                    <span className="material-symbols-outlined text-[16px] text-primary shrink-0 mt-0.5">
                                      build_circle
                                    </span>
                                    <span className="leading-relaxed break-words min-w-0">{line}</span>
                                  </li>
                                ))}
                            </ul>
                          </div>
                        )}

                        {plan.post_fix_verification.length > 0 && (
                          <div className="flex flex-col gap-1 min-w-0 pt-1 border-t border-surface-container-high/30">
                            <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                              Verification steps
                            </span>
                            <ul className="flex flex-col gap-1 pl-1">
                              {plan.post_fix_verification.map((step, idx) => (
                                <li key={idx} className="flex items-start gap-2 text-sm text-on-surface min-w-0">
                                  <span className="material-symbols-outlined text-[16px] text-emerald-600 shrink-0 mt-0.5">
                                    check_circle
                                  </span>
                                  <span className="leading-relaxed break-words min-w-0">{step}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {plan.rollback_considerations.length > 0 && (
                          <div className="flex flex-col gap-1 min-w-0 pt-1 border-t border-surface-container-high/30">
                            <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                              Rollback considerations
                            </span>
                            <ul className="flex flex-col gap-1 pl-1">
                              {plan.rollback_considerations.map((item, idx) => (
                                <li key={idx} className="flex items-start gap-2 text-sm text-on-surface min-w-0">
                                  <span className="material-symbols-outlined text-[16px] text-amber-600 shrink-0 mt-0.5">
                                    undo
                                  </span>
                                  <span className="leading-relaxed break-words min-w-0">{item}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Expanded Details Panel */}
                    {isExpanded && (
                      <div className="mt-space-xs pt-space-md border-t border-surface-container-high/60 flex flex-col gap-space-md bg-surface-container-low/50 p-space-md rounded-lg">
                        {/* 1. Full Rationale with citations */}
                        {(() => {
                          const parts = splitCitations(hyp.rationale, evidenceIndex);
                          const bracketedIds = parts
                            .filter((part) => part.type === 'evidence' && part.value)
                            .map((part) => part.value);
                          const bareIds =
                            typeof hyp.rationale === 'string'
                              ? hyp.rationale.match(/\bEV-[A-Za-z0-9-]+\b/g) || []
                              : [];
                          const rationaleEvidenceIds = Array.from(new Set([...bracketedIds, ...bareIds]));
                          const cleanedRationale =
                            typeof hyp.rationale === 'string' && rationaleEvidenceIds.length > 0
                              ? parts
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
                                  .trim() || hyp.rationale
                              : hyp.rationale;
                          const bottomEvidenceIds =
                            rationaleEvidenceIds.length > 0
                              ? rationaleEvidenceIds
                              : Array.from(
                                  new Set([
                                    ...(hyp.supporting_evidence_ids || []),
                                    ...(hyp.contradictory_evidence_ids || [])
                                  ])
                                );

                          return (
                            <div className="flex flex-col gap-1.5 min-w-0">
                              <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant font-bold">
                                Reasoning & Evidence
                              </span>
                              <p className="font-body-md text-body-md text-on-surface leading-relaxed break-words">
                                {cleanedRationale}
                              </p>
                              {bottomEvidenceIds.length > 0 && (
                                <div className="flex items-center gap-1.5 flex-wrap pt-1">
                                  {bottomEvidenceIds.map((evId) => (
                                    <EvidenceChip
                                      key={evId}
                                      id={evId}
                                      evidenceIndex={evidenceIndex}
                                      onOpen={onViewEvidence}
                                    />
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {/* 2. Uncertainty and Limitations */}
                        <div className="flex flex-col gap-1.5 pt-2 border-t border-surface-container-high/40 min-w-0">
                          <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant font-bold flex items-center gap-1.5">
                            <span className="material-symbols-outlined text-[16px] text-amber-600">help</span>
                            <span>Uncertainty and Limitations</span>
                          </span>
                          {hyp.uncertainty_and_limitations.length > 0 ? (
                            <ul className="flex flex-col gap-1.5 pl-1">
                              {hyp.uncertainty_and_limitations.map((lim, idx) => (
                                <li key={idx} className="flex items-start gap-2 text-sm text-on-surface min-w-0">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0 mt-2"></span>
                                  <span className="leading-relaxed break-words min-w-0">{renderRichTextWithCitations(lim)}</span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <span className="text-xs text-on-surface-variant italic">No limitations noted</span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            ) : hasRealInvestigation ? (
              <div className="bg-surface-container-lowest rounded-xl p-space-xl border border-surface-container-high/40 text-center text-on-surface-variant italic">
                No hypotheses available in investigation output.
              </div>
            ) : (
              <div className="bg-surface-container-lowest rounded-xl p-space-xl border border-surface-container-high/40 text-center text-on-surface-variant italic">
                —
              </div>
            )}
          </div>

          {/* Right Column: Evidence Overview & Next Steps (4 cols) */}
          <div className="lg:col-span-4 flex flex-col gap-space-lg">
            {/* Evidence Overview Card (Per-source_type counts from real canonical_evidence) */}
            <div className="bg-surface-container-lowest rounded-xl p-space-xl shadow-xs flex flex-col gap-space-md border border-surface-container-high/40">
              <div className="flex items-center justify-between">
                <h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold">Evidence Overview</h3>
                <span className="font-label-sm text-label-sm text-on-surface-variant font-medium">
                  {totalEvidenceCount > 0 ? `${totalEvidenceCount} Total` : hasRealInvestigation ? '0 Total' : '—'}
                </span>
              </div>
              <div className="flex flex-col gap-space-sm">
                {Object.keys(computedSummary.bySourceType).length > 0 ? (
                  Object.entries(computedSummary.bySourceType).map(([type, count]) => (
                    <div
                      key={type}
                      onClick={() => onViewEvidence && onViewEvidence()}
                      className="flex items-center justify-between p-space-sm rounded-lg hover:bg-surface-container-low transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-space-sm">
                        <div className="w-6 h-6 rounded bg-blue-50 flex items-center justify-center text-primary">
                          <span className="material-symbols-outlined text-[16px]">{getSourceTypeIcon(type)}</span>
                        </div>
                        <span className="font-body-md text-body-md text-on-surface capitalize">{getEvidenceLabel(type)}</span>
                      </div>
                      <span className="font-headline-sm text-headline-sm text-on-surface font-semibold">{count}</span>
                    </div>
                  ))
                ) : evidenceSummaryError ? (
                  <div className="text-xs text-error py-2">{evidenceSummaryError}</div>
                ) : hasRealInvestigation ? (
                  <div className="text-xs text-on-surface-variant italic py-2">No evidence categories available</div>
                ) : (
                  <div className="text-xs text-on-surface-variant italic py-2">—</div>
                )}
              </div>
            </div>

            {/* Remediation Plan Card (Rank 1 hypothesis remediation_plan) */}
            <div className="bg-surface-container-lowest rounded-xl p-space-xl shadow-xs flex flex-col gap-space-md border border-surface-container-high/40">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold">Remediation Plan (Hypothesis #1)</h3>
                {rank1RemediationPlan?.human_approval_required === true && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">
                    Human approval required
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-space-sm">
                {hasRealInvestigation && rank1RemediationPlan ? (
                  <>
                    {rank1RemediationPlan.proposed_fix && (
                      <div className="flex flex-col gap-1 min-w-0">
                        <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                          Proposed fix
                        </span>
                        {rank1RemediationPlan.proposed_fix
                          .split(/\r?\n/)
                          .map((line) => line.replace(/^\s*[-*•]\s+/, '').trim())
                          .filter(Boolean)
                          .map((line, idx) => (
                            <div key={idx} className="flex items-start gap-space-sm p-space-xs min-w-0">
                              <span className="material-symbols-outlined text-primary text-[18px] shrink-0 mt-0.5">
                                build_circle
                              </span>
                              <span className="font-body-md text-body-md text-on-surface break-words leading-relaxed min-w-0">
                                {line}
                              </span>
                            </div>
                          ))}
                      </div>
                    )}
                    {rank1RemediationPlan.post_fix_verification.length > 0 && (
                      <div className="flex flex-col gap-1 min-w-0 pt-2 border-t border-surface-container-high/40">
                        <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                          Verification steps
                        </span>
                        {rank1RemediationPlan.post_fix_verification.map((step, idx) => (
                          <div key={idx} className="flex items-start gap-space-sm p-space-xs min-w-0">
                            <span className="material-symbols-outlined text-emerald-600 text-[18px] shrink-0 mt-0.5">
                              check_circle
                            </span>
                            <span className="font-body-md text-body-md text-on-surface break-words min-w-0">
                              {step}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {rank1RemediationPlan.rollback_considerations.length > 0 && (
                      <div className="flex flex-col gap-1 min-w-0 pt-2 border-t border-surface-container-high/40">
                        <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                          Rollback considerations
                        </span>
                        {rank1RemediationPlan.rollback_considerations.map((item, idx) => (
                          <div key={idx} className="flex items-start gap-space-sm p-space-xs min-w-0">
                            <span className="material-symbols-outlined text-amber-600 text-[18px] shrink-0 mt-0.5">
                              undo
                            </span>
                            <span className="font-body-md text-body-md text-on-surface break-words min-w-0">
                              {item}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-xs text-on-surface-variant italic py-2">—</div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-space-sm pt-space-md">
                <button
                  type="button"
                  onClick={onExportReport}
                  className="inline-flex items-center justify-center gap-space-xs px-space-md py-2.5 rounded-lg bg-surface-container-lowest text-on-surface hover:bg-surface-container-low transition-colors font-headline-sm text-headline-sm border border-surface-container-high/60 cursor-pointer shadow-xs font-semibold"
                >
                  <span className="material-symbols-outlined text-[16px]">file_download</span>
                  <span>Export Report</span>
                </button>
                <button
                  type="button"
                  onClick={onProceedToHumanReview}
                  className="inline-flex items-center justify-center gap-space-xs px-space-md py-2.5 rounded-lg bg-primary text-on-primary hover:bg-primary-container transition-colors font-headline-sm text-headline-sm shadow-xs cursor-pointer font-semibold"
                >
                  <span>Human Review</span>
                  <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
                </button>
              </div>
            </div>
          </div>
        </div>
          </>
        )}

        {/* TAB 2: EVIDENCE OVERVIEW */}
        {activeTab === 'evidence' && (
          <div className="flex flex-col gap-space-lg">
            <div className="bg-surface-container-lowest rounded-xl p-space-xl shadow-xs flex flex-col gap-space-md border border-surface-container-high/40">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex flex-col">
                  <h2 className="font-headline-md text-headline-md text-on-surface font-semibold">
                    Evidence Overview
                  </h2>
                  <p className="font-body-sm text-body-sm text-on-surface-variant">
                    {totalEvidenceCount > 0
                      ? `${totalEvidenceCount} telemetry artifacts indexed for ${incidentId}`
                      : hasRealInvestigation
                      ? '0 telemetry artifacts indexed'
                      : '—'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onViewEvidence && onViewEvidence()}
                  className="inline-flex items-center gap-space-xs px-space-md py-2 rounded-lg bg-primary text-on-primary hover:bg-primary-container transition-colors font-headline-sm text-sm font-semibold cursor-pointer"
                >
                  <span>Open Evidence Explorer</span>
                  <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-space-sm">
                {Object.keys(computedSummary.bySourceType).length > 0 ? (
                  Object.entries(computedSummary.bySourceType).map(([type, count]) => (
                    <div
                      key={type}
                      onClick={() => onViewEvidence && onViewEvidence()}
                      className="flex items-center justify-between p-space-md rounded-lg bg-surface-container-low hover:bg-surface-container transition-colors cursor-pointer border border-surface-container"
                    >
                      <div className="flex items-center gap-space-sm">
                        <div className="w-8 h-8 rounded bg-blue-50 flex items-center justify-center text-primary">
                          <span className="material-symbols-outlined text-[18px]">{getSourceTypeIcon(type)}</span>
                        </div>
                        <span className="font-body-md text-body-md text-on-surface capitalize font-medium">{getEvidenceLabel(type)}</span>
                      </div>
                      <span className="font-headline-sm text-headline-sm text-on-surface font-bold">{count}</span>
                    </div>
                  ))
                ) : evidenceSummaryError ? (
                  <div className="text-xs text-error py-2">{evidenceSummaryError}</div>
                ) : (
                  <div className="text-xs text-on-surface-variant italic py-2">—</div>
                )}
              </div>

              {canonicalEvidence.length > 0 && (
                <div className="flex flex-col divide-y divide-surface-container-high/40 pt-space-sm border-t border-surface-container-high/40">
                  {canonicalEvidence.map((item) => (
                    <div
                      key={item.evidence_id}
                      onClick={() => onViewEvidence && onViewEvidence(item.evidence_id)}
                      className="py-2.5 px-2 flex items-center justify-between gap-2 flex-wrap hover:bg-surface-container-low rounded-lg cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <EvidenceChip id={item.evidence_id} evidenceIndex={evidenceIndex} onOpen={onViewEvidence} />
                        <span className="text-xs font-medium text-on-surface capitalize">
                          {getEvidenceLabel(item.source_type) || '—'} · {item.service || '—'}
                        </span>
                      </div>
                      <span className="font-code-sm text-xs text-on-surface-variant whitespace-nowrap">
                        {item.event_timestamp ? formatUtcDateTime(item.event_timestamp) : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: VALIDATION RESULTS (Bound directly to validation_errors JSONB shapes) */}
        {activeTab === 'validation' && (() => {
          const overallStatus = validationDetails?.overall_validation_status || null;
          const overallBadge = mapValidationStatusBadge(overallStatus);

          const completeness = parsedValidation?.completeness;
          const evidenceVal = parsedValidation?.evidenceVal;
          const unsupported = parsedValidation?.unsupported;
          const contradictions = parsedValidation?.contradictions;
          const missing = parsedValidation?.missing;

          // Derived stats for 5 summary cards strictly from real JSONB (unknown/empty -> "—")
          const compErrors = Array.isArray(completeness?.errors) ? completeness.errors : null;
          const compStatusRaw = typeof completeness?.status === 'string' && completeness.status.trim()
            ? completeness.status.trim()
            : null;
          const compMapped = compStatusRaw ? mapValidationStatusBadge(compStatusRaw) : null;
          const compCardStat = !validationDetails
            ? '—'
            : compMapped
            ? compMapped.label
            : compErrors
            ? `${compErrors.length} Error${compErrors.length === 1 ? '' : 's'}`
            : '—';
          const compCardSub = compMapped && compErrors
            ? `${compErrors.length} error${compErrors.length === 1 ? '' : 's'}`
            : null;
          const compCardTone = !validationDetails
            ? 'neutral'
            : compErrors && compErrors.length > 0 && compMapped?.tone === 'green'
            ? 'amber'
            : compMapped
            ? compMapped.tone
            : compErrors
            ? (compErrors.length > 0 ? 'red' : 'green')
            : 'neutral';

          const evErrors = Array.isArray(evidenceVal?.errors) ? evidenceVal.errors : null;
          const evStatusRaw = typeof evidenceVal?.status === 'string' && evidenceVal.status.trim()
            ? evidenceVal.status.trim()
            : null;
          const evMapped = evStatusRaw ? mapValidationStatusBadge(evStatusRaw) : null;
          const evAssessments = Array.isArray(evidenceVal?.hypothesis_assessments)
            ? evidenceVal.hypothesis_assessments
            : [];
          const validatedEvIdSet = new Set();
          evAssessments.forEach((h) => {
            if (Array.isArray(h?.supporting_evidence_ids)) {
              h.supporting_evidence_ids.forEach((id) => {
                if (id) validatedEvIdSet.add(String(id).trim());
              });
            }
            if (Array.isArray(h?.contradictory_evidence_ids)) {
              h.contradictory_evidence_ids.forEach((id) => {
                if (id) validatedEvIdSet.add(String(id).trim());
              });
            }
          });
          const evCardStat = !validationDetails
            ? '—'
            : validatedEvIdSet.size > 0
            ? String(validatedEvIdSet.size)
            : evMapped
            ? evMapped.label
            : evErrors
            ? `${evErrors.length} Error${evErrors.length === 1 ? '' : 's'}`
            : '—';
          const evCardSub = !validationDetails
            ? null
            : validatedEvIdSet.size > 0
            ? [evMapped?.label, evidenceVal?.overall_assessment].filter(Boolean).join(' · ') || null
            : evMapped && evErrors
            ? `${evErrors.length} error${evErrors.length === 1 ? '' : 's'}`
            : null;
          const evCardTone = !validationDetails
            ? 'neutral'
            : evErrors && evErrors.length > 0
            ? (evMapped?.tone === 'red' ? 'red' : 'amber')
            : evMapped
            ? evMapped.tone
            : validatedEvIdSet.size > 0
            ? 'green'
            : 'neutral';

          const unsupArray = Array.isArray(unsupported) ? unsupported : null;
          const unsupStat = !validationDetails || !unsupArray ? '—' : String(unsupArray.length);
          const unsupTone = !validationDetails || !unsupArray ? 'neutral' : unsupArray.length > 0 ? 'amber' : 'green';

          const contrArray = Array.isArray(contradictions) ? contradictions : null;
          const contrStat = !validationDetails || !contrArray ? '—' : String(contrArray.length);
          const contrTone = !validationDetails || !contrArray ? 'neutral' : contrArray.length > 0 ? 'amber' : 'green';

          const missArray = Array.isArray(missing) ? missing : null;
          const missStat = !validationDetails || !missArray ? '—' : String(missArray.length);
          const missTone = !validationDetails || !missArray ? 'neutral' : missArray.length > 0 ? 'amber' : 'green';

          const getCardIconStyle = (tone) => {
            if (tone === 'green') return { wrap: 'bg-emerald-50 text-emerald-600', icon: 'check_circle' };
            if (tone === 'amber') return { wrap: 'bg-amber-50 text-amber-600', icon: 'warning' };
            if (tone === 'red') return { wrap: 'bg-rose-50 text-rose-600', icon: 'error' };
            return { wrap: 'bg-slate-100 text-slate-500', icon: 'help' };
          };

          const getPillStyle = (tone, badgeLabel) => {
            if (tone === 'green') {
              return {
                pillClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
                icon: 'check_circle',
                iconClass: 'text-emerald-600',
                label: badgeLabel
              };
            }
            if (tone === 'red') {
              return {
                pillClass: 'bg-rose-50 text-rose-700 border-rose-200/70',
                icon: 'error',
                iconClass: 'text-rose-600',
                label: badgeLabel
              };
            }
            if (tone === 'amber') {
              return {
                pillClass: 'bg-amber-50 text-amber-800 border-amber-200/70',
                icon: 'warning',
                iconClass: 'text-amber-600',
                label: badgeLabel
              };
            }
            return {
              pillClass: 'bg-slate-100 text-slate-700 border-slate-200/80',
              icon: 'info',
              iconClass: 'text-slate-500',
              label: badgeLabel
            };
          };

          const renderErrorObjectCard = (err, idx) => {
            if (!err || typeof err !== 'object') {
              return (
                <div key={idx} className="rounded-lg border border-surface-container-high/50 bg-surface-container-low/40 p-3 text-xs">
                  <DefensiveJsonbValue value={err} emptyText="None reported" />
                </div>
              );
            }
            const sev = err.severity ? String(err.severity).toUpperCase() : null;
            const sevClass =
              sev === 'HIGH' || sev === 'CRITICAL'
                ? 'bg-rose-50 text-rose-700 border-rose-200'
                : sev === 'MEDIUM'
                ? 'bg-amber-50 text-amber-800 border-amber-200'
                : 'bg-slate-100 text-slate-700 border-slate-200';
            const hasRank = err.affected_hypothesis_rank !== null && err.affected_hypothesis_rank !== undefined;
            const hasEvId = Boolean(err.affected_evidence_id);
            const whyVal = err.why_it_matters || err.explanation || err.reason || err.recommendation || null;

            return (
              <div
                key={idx}
                className="rounded-lg border border-surface-container-high/50 bg-surface-container-low/40 p-3.5 flex flex-col gap-2 text-xs"
              >
                {(err.category || err.error_code || sev) && (
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="flex flex-col gap-0.5">
                      <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                        What was checked
                      </span>
                      <span className="font-medium text-on-surface">
                        {[err.category, err.error_code].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                    {sev && (
                      <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${sevClass}`}>
                        {sev}
                      </span>
                    )}
                  </div>
                )}

                {err.message && (
                  <div className="flex flex-col gap-0.5">
                    <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                      Issue identified
                    </span>
                    <span className="text-on-surface leading-relaxed">{err.message}</span>
                  </div>
                )}

                {(hasRank || hasEvId) && (
                  <div className="flex flex-col gap-1">
                    <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                      Affected claim / Evidence ID
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {hasRank && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[11px] font-semibold whitespace-nowrap">
                          Hypothesis #{err.affected_hypothesis_rank}
                        </span>
                      )}
                      {hasEvId && (
                        <EvidenceChip
                          id={err.affected_evidence_id}
                          evidenceIndex={evidenceIndex}
                          onOpen={onViewEvidence}
                        />
                      )}
                    </div>
                  </div>
                )}

                {whyVal && (
                  <div className="flex flex-col gap-0.5">
                    <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                      {err.why_it_matters || err.explanation || err.reason ? 'Why it matters' : 'Recommendation'}
                    </span>
                    <span className="text-on-surface-variant leading-relaxed">{whyVal}</span>
                  </div>
                )}
              </div>
            );
          };

          const summaryCards = [
            {
              key: 'completeness',
              label: 'Completeness checks',
              stat: compCardStat,
              sub: compCardSub,
              tone: compCardTone
            },
            {
              key: 'evidence',
              label: 'Evidence IDs validated',
              stat: evCardStat,
              sub: evCardSub,
              tone: evCardTone
            },
            {
              key: 'unsupported',
              label: 'Unsupported claims',
              stat: unsupStat,
              sub: unsupArray ? (unsupArray.length === 0 ? 'None' : `${unsupArray.length} found`) : null,
              tone: unsupTone
            },
            {
              key: 'contradictions',
              label: 'Contradictions',
              stat: contrStat,
              sub: contrArray ? (contrArray.length === 0 ? 'None' : `${contrArray.length} found`) : null,
              tone: contrTone
            },
            {
              key: 'missing',
              label: 'Missing information',
              stat: missStat,
              sub: missArray ? (missArray.length === 0 ? 'None' : `${missArray.length} item${missArray.length === 1 ? '' : 's'}`) : null,
              tone: missTone
            }
          ];

          const accordionSections = [
            {
              key: 'completeness_check',
              title: 'Completeness Check',
              pill: !validationDetails
                ? getPillStyle('neutral', '—')
                : compErrors && compErrors.length > 0
                ? getPillStyle('red', `${compErrors.length} Issue${compErrors.length === 1 ? '' : 's'}`)
                : compMapped
                ? getPillStyle(compMapped.tone, compMapped.label)
                : getPillStyle('neutral', 'None reported'),
              renderContent: () => {
                if (!validationDetails) {
                  return <span className="text-on-surface-variant">Validation record not available</span>;
                }
                if (!isNonEmptyJsonb(completeness)) {
                  return <span className="text-on-surface-variant">None reported</span>;
                }
                const errorsList = Array.isArray(completeness?.errors) ? completeness.errors : [];
                if (errorsList.length === 0) {
                  if (!compMapped) {
                    return <DefensiveJsonbValue value={completeness} emptyText="None reported" />;
                  }
                  return (
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                          What was checked:
                        </span>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold border ${compMapped.badgeClass}`}>
                          Completeness ({compMapped.label})
                        </span>
                      </div>
                      <span className="text-on-surface-variant">None reported</span>
                    </div>
                  );
                }
                return (
                  <div className="flex flex-col gap-2.5">
                    {errorsList.map((err, idx) => renderErrorObjectCard(err, idx))}
                  </div>
                );
              }
            },
            {
              key: 'evidence_validation',
              title: 'Evidence IDs Validated',
              pill: !validationDetails
                ? getPillStyle('neutral', '—')
                : evErrors && evErrors.length > 0
                ? getPillStyle('red', `${evErrors.length} Issue${evErrors.length === 1 ? '' : 's'}`)
                : evMapped
                ? getPillStyle(evMapped.tone, evMapped.label)
                : getPillStyle('neutral', 'None reported'),
              renderContent: () => {
                if (!validationDetails) {
                  return <span className="text-on-surface-variant">Validation record not available</span>;
                }
                if (!isNonEmptyJsonb(evidenceVal)) {
                  return <span className="text-on-surface-variant">None reported</span>;
                }
                const errorsList = Array.isArray(evidenceVal?.errors) ? evidenceVal.errors : [];
                const assessmentsList = Array.isArray(evidenceVal?.hypothesis_assessments)
                  ? evidenceVal.hypothesis_assessments
                  : [];
                if (errorsList.length === 0 && assessmentsList.length === 0) {
                  if (!evMapped && isNonEmptyJsonb(evidenceVal)) {
                    return <DefensiveJsonbValue value={evidenceVal} emptyText="None reported" />;
                  }
                  return <span className="text-on-surface-variant">None reported</span>;
                }
                return (
                  <div className="flex flex-col gap-3">
                    {errorsList.length > 0 && (
                      <div className="flex flex-col gap-2">
                        {errorsList.map((err, idx) => renderErrorObjectCard(err, idx))}
                      </div>
                    )}
                    {assessmentsList.length > 0 && (
                      <div className="flex flex-col gap-2.5">
                        {assessmentsList.map((h, idx) => {
                          const hClaims = Array.isArray(h?.unsupported_claims) ? h.unsupported_claims : [];
                          const supIds = Array.isArray(h?.supporting_evidence_ids) ? h.supporting_evidence_ids : [];
                          const conIds = Array.isArray(h?.contradictory_evidence_ids) ? h.contradictory_evidence_ids : [];
                          const assessStr = typeof h?.assessment === 'string' ? h.assessment.trim() : null;
                          const assessClass = assessStr?.toUpperCase() === 'SUPPORTED'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : assessStr?.toUpperCase() === 'CONTRADICTED'
                            ? 'bg-amber-50 text-amber-800 border-amber-200'
                            : 'bg-slate-100 text-slate-700 border-slate-200';

                          return (
                            <div
                              key={idx}
                              className="rounded-lg border border-surface-container-high/50 bg-surface-container-low/40 p-3.5 flex flex-col gap-2 text-xs"
                            >
                              {(h?.rank != null || h?.hypothesis || assessStr) && (
                                <div className="flex items-start justify-between gap-2 flex-wrap">
                                  <div className="flex flex-col gap-1 min-w-0 flex-1">
                                    <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                                      What was checked
                                    </span>
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      {h?.rank != null && (
                                        <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[11px] font-semibold whitespace-nowrap">
                                          Hypothesis #{h.rank}
                                        </span>
                                      )}
                                      {h?.hypothesis && (
                                        <span className="font-medium text-on-surface">{h.hypothesis}</span>
                                      )}
                                    </div>
                                  </div>
                                  {assessStr && (
                                    <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${assessClass}`}>
                                      {assessStr}
                                    </span>
                                  )}
                                </div>
                              )}

                              {hClaims.length > 0 && (
                                <div className="flex flex-col gap-1">
                                  <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                                    Issue identified
                                  </span>
                                  <ul className="flex flex-col gap-1">
                                    {hClaims.map((claim, cIdx) => (
                                      <li key={cIdx} className="text-on-surface flex items-start gap-1.5">
                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0 mt-1.5" />
                                        <span>{typeof claim === 'string' ? claim : JSON.stringify(claim)}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              {(supIds.length > 0 || conIds.length > 0) && (
                                <div className="flex flex-col gap-1">
                                  <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                                    Affected claim / Evidence ID
                                  </span>
                                  <div className="flex flex-col gap-1.5">
                                    {supIds.length > 0 && (
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="text-[11px] font-medium text-emerald-700">Supporting:</span>
                                        {supIds.map((evId) => (
                                          <EvidenceChip
                                            key={`sup-${evId}`}
                                            id={evId}
                                            evidenceIndex={evidenceIndex}
                                            onOpen={onViewEvidence}
                                          />
                                        ))}
                                      </div>
                                    )}
                                    {conIds.length > 0 && (
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="text-[11px] font-medium text-amber-700">Contradictory:</span>
                                        {conIds.map((evId) => (
                                          <EvidenceChip
                                            key={`con-${evId}`}
                                            id={evId}
                                            evidenceIndex={evidenceIndex}
                                            onOpen={onViewEvidence}
                                          />
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              )}

                              {h?.explanation && (
                                <div className="flex flex-col gap-0.5">
                                  <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                                    Why it matters
                                  </span>
                                  <p className="text-on-surface-variant leading-relaxed">
                                    {renderRichTextWithCitations(h.explanation)}
                                  </p>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }
            },
            {
              key: 'unsupported_claims',
              title: 'Unsupported Claims',
              pill: !validationDetails
                ? getPillStyle('neutral', '—')
                : unsupArray && unsupArray.length > 0
                ? getPillStyle('amber', `${unsupArray.length} Found`)
                : !unsupArray && isNonEmptyJsonb(unsupported)
                ? getPillStyle('amber', 'Unexpected Format')
                : getPillStyle('green', 'None Found'),
              renderContent: () => {
                if (!validationDetails) {
                  return <span className="text-on-surface-variant">Validation record not available</span>;
                }
                if (!unsupArray && isNonEmptyJsonb(unsupported)) {
                  return <DefensiveJsonbValue value={unsupported} emptyText="None reported" />;
                }
                if (!unsupArray || unsupArray.length === 0) {
                  return <span className="text-on-surface-variant">None reported</span>;
                }
                return (
                  <div className="flex flex-col gap-2.5">
                    {unsupArray.map((item, idx) => {
                      if (typeof item === 'string') {
                        return (
                          <div key={idx} className="rounded-lg border border-amber-200/80 bg-amber-50/40 p-3.5 text-xs flex flex-col gap-0.5">
                            <span className="font-label-sm text-[11px] uppercase tracking-wider text-amber-800 font-semibold">
                              Issue identified
                            </span>
                            <span className="text-on-surface">{item}</span>
                          </div>
                        );
                      }
                      const hasRank = item?.rank !== null && item?.rank !== undefined;
                      const itemEvIds = Array.isArray(item?.evidence_ids) ? item.evidence_ids : [];
                      const whyVal = item?.why_it_matters || item?.explanation || item?.reason || null;
                      return (
                        <div
                          key={idx}
                          className="rounded-lg border border-amber-200/80 bg-amber-50/40 p-3.5 flex flex-col gap-2 text-xs"
                        >
                          {item?.claim && (
                            <div className="flex flex-col gap-0.5">
                              <span className="font-label-sm text-[11px] uppercase tracking-wider text-amber-800 font-semibold">
                                Issue identified
                              </span>
                              <span className="text-on-surface leading-relaxed">{item.claim}</span>
                            </div>
                          )}
                          {(hasRank || itemEvIds.length > 0) && (
                            <div className="flex flex-col gap-1">
                              <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                                Affected claim / Evidence ID
                              </span>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {hasRank && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[11px] font-semibold whitespace-nowrap">
                                    Hypothesis #{item.rank}
                                  </span>
                                )}
                                {itemEvIds.map((evId) => (
                                  <EvidenceChip
                                    key={evId}
                                    id={evId}
                                    evidenceIndex={evidenceIndex}
                                    onOpen={onViewEvidence}
                                  />
                                ))}
                              </div>
                            </div>
                          )}
                          {whyVal && (
                            <div className="flex flex-col gap-0.5">
                              <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                                Why it matters
                              </span>
                              <span className="text-on-surface-variant leading-relaxed">{whyVal}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              }
            },
            {
              key: 'contradictions',
              title: 'Contradictions',
              pill: !validationDetails
                ? getPillStyle('neutral', '—')
                : contrArray && contrArray.length > 0
                ? getPillStyle('amber', `${contrArray.length} Found`)
                : !contrArray && isNonEmptyJsonb(contradictions)
                ? getPillStyle('amber', 'Unexpected Format')
                : getPillStyle('green', 'None Found'),
              renderContent: () => {
                if (!validationDetails) {
                  return <span className="text-on-surface-variant">Validation record not available</span>;
                }
                if (!contrArray && isNonEmptyJsonb(contradictions)) {
                  return <DefensiveJsonbValue value={contradictions} emptyText="None reported" />;
                }
                if (!contrArray || contrArray.length === 0) {
                  return <span className="text-on-surface-variant">None reported</span>;
                }
                return (
                  <div className="flex flex-col gap-2.5">
                    {contrArray.map((item, idx) => {
                      if (!item || typeof item !== 'object') {
                        return (
                          <div key={idx} className="rounded-lg border border-surface-container-high/50 bg-surface-container-low/40 p-3 text-xs">
                            <DefensiveJsonbValue value={item} emptyText="None reported" />
                          </div>
                        );
                      }
                      const hasRank = item.rank !== null && item.rank !== undefined;
                      const evIds = Array.isArray(item.evidence_ids) ? item.evidence_ids : [];
                      const issueText = item.description || item.claim || item.assessment || null;
                      const whyVal = item.why_it_matters || item.explanation || item.reason || null;
                      return (
                        <div
                          key={idx}
                          className="rounded-lg border border-surface-container-high/50 bg-surface-container-low/40 p-3.5 flex flex-col gap-2 text-xs"
                        >
                          {hasRank && (
                            <div className="flex flex-col gap-1">
                              <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                                What was checked
                              </span>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[11px] font-semibold whitespace-nowrap">
                                  Hypothesis #{item.rank}
                                </span>
                              </div>
                            </div>
                          )}
                          {issueText && (
                            <div className="flex flex-col gap-0.5">
                              <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                                Issue identified
                              </span>
                              <span className="inline-flex items-center self-start px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200/70 font-semibold">
                                {issueText}
                              </span>
                            </div>
                          )}
                          {evIds.length > 0 && (
                            <div className="flex flex-col gap-1">
                              <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                                Affected claim / Evidence ID
                              </span>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {evIds.map((evId) => (
                                  <EvidenceChip
                                    key={evId}
                                    id={evId}
                                    evidenceIndex={evidenceIndex}
                                    onOpen={onViewEvidence}
                                  />
                                ))}
                              </div>
                            </div>
                          )}
                          {whyVal && (
                            <div className="flex flex-col gap-0.5">
                              <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                                Why it matters
                              </span>
                              <span className="text-on-surface-variant leading-relaxed">{whyVal}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              }
            },
            {
              key: 'missing_information',
              title: 'Missing Information',
              pill: !validationDetails
                ? getPillStyle('neutral', '—')
                : missArray && missArray.length > 0
                ? getPillStyle('amber', `${missArray.length} Item${missArray.length === 1 ? '' : 's'}`)
                : !missArray && isNonEmptyJsonb(missing)
                ? getPillStyle('amber', 'Unexpected Format')
                : getPillStyle('green', 'None Found'),
              renderContent: () => {
                if (!validationDetails) {
                  return <span className="text-on-surface-variant">Validation record not available</span>;
                }
                if (!missArray && isNonEmptyJsonb(missing)) {
                  return <DefensiveJsonbValue value={missing} emptyText="None reported" />;
                }
                if (!missArray || missArray.length === 0) {
                  return <span className="text-on-surface-variant">None reported</span>;
                }
                return (
                  <div className="flex flex-col gap-2.5">
                    {missArray.map((item, idx) => {
                      if (typeof item === 'string') {
                        return (
                          <div
                            key={idx}
                            className="rounded-lg border border-surface-container-high/50 bg-surface-container-low/40 p-3.5 flex flex-col gap-0.5 text-xs"
                          >
                            <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                              Issue identified
                            </span>
                            <span className="text-on-surface leading-relaxed">{item}</span>
                          </div>
                        );
                      }
                      return (
                        <div key={idx} className="rounded-lg border border-surface-container-high/50 bg-surface-container-low/40 p-3 text-xs">
                          <DefensiveJsonbValue value={item} emptyText="None reported" />
                        </div>
                      );
                    })}
                  </div>
                );
              }
            }
          ];

          return (
            <div className="flex flex-col gap-5">
              {/* Part D: Human Review Required Banner (top of tab) */}
              {!loadingValidation && validationDetails && (
                validationDetails.human_review_required === true ? (
                  <div className="bg-amber-50/90 border border-amber-300/80 rounded-xl p-4 flex items-center justify-between gap-3.5 shadow-xs flex-wrap">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                        <span
                          className="material-symbols-outlined text-[22px]"
                          style={{ fontVariationSettings: "'FILL' 1" }}
                        >
                          warning
                        </span>
                      </div>
                      <span className="font-body-md text-body-md font-semibold text-amber-950 break-words">
                        Human review required before this RCA is accepted. No automated remediation is performed.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={onProceedToHumanReview}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-on-primary hover:bg-primary-container transition-colors font-headline-sm text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap"
                    >
                      <span>Proceed to Human Review</span>
                      <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
                    </button>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-2 self-start px-3 py-1.5 rounded-lg bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700">
                    <span className="material-symbols-outlined text-[16px] text-slate-500">info</span>
                    <span>No human review flagged</span>
                  </div>
                )
              )}

              {/* Part A: Title, validated_at timestamp, and Overall Status Badge */}
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-3 flex-wrap">
                  <h2 className="font-headline-md text-headline-md text-on-surface font-semibold">
                    Validation Results
                  </h2>
                  <span className="font-code-sm text-xs text-on-surface-variant">
                    Validated: {validationDetails?.validated_at ? formatUtcDateTime(validationDetails.validated_at) : '—'}
                  </span>
                </div>
                <div className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-medium text-xs border whitespace-nowrap ${overallBadge.badgeClass}`}>
                  <span
                    className="material-symbols-outlined text-[16px]"
                    style={{ fontVariationSettings: "'FILL' 1" }}
                  >
                    {overallBadge.icon}
                  </span>
                  <span className="font-label-md text-label-md whitespace-nowrap">
                    {overallBadge.label}
                  </span>
                </div>
              </div>

              {/* Part E: Loading, Fetch/RLS Error, and Missing Record states */}
              {loadingValidation && (
                <div className="p-4 rounded-xl bg-surface-container-lowest border border-surface-container-high/40 text-xs text-on-surface-variant">
                  Loading validation results...
                </div>
              )}

              {validationLoadError && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                  <span className="material-symbols-outlined text-[18px] text-rose-600 shrink-0 mt-0.5">error</span>
                  <div className="flex flex-col gap-0.5">
                    <span className="font-semibold">Unable to load validation results</span>
                    <span>
                      {validationLoadError?.message || String(validationLoadError)}
                      {validationLoadError?.hint ? ` ${validationLoadError.hint}` : ''}
                    </span>
                  </div>
                </div>
              )}

              {!loadingValidation && !validationDetails && !validationLoadError && (
                <div className="p-4 rounded-xl bg-surface-container-lowest border border-surface-container-high/40 text-xs text-on-surface-variant">
                  Validation record not available
                </div>
              )}

              {/* Part B: validation_summary above the 5 summary cards */}
              {validationDetails && (
                <div className="bg-surface-container-lowest rounded-xl p-4 shadow-xs border border-surface-container-high/40 flex flex-col gap-1">
                  <span className="font-label-sm text-[11px] uppercase tracking-wider text-on-surface-variant font-semibold">
                    Validation Summary
                  </span>
                  <p className="font-body-sm text-body-sm text-on-surface leading-relaxed break-words">
                    {validationDetails.validation_summary?.trim() || '—'}
                  </p>
                </div>
              )}

              {/* Scenario 4: Highlight invalid Evidence IDs detected from validation_errors or missing from canonical_evidence */}
              {validationDetails && (() => {
                const invalidIds = detectInvalidEvidenceIds(validationDetails, evidenceIndex);
                if (invalidIds.length === 0) return null;
                return (
                  <div className="bg-rose-50/80 border border-rose-200 rounded-xl p-3.5 flex flex-col gap-1.5 text-xs">
                    <div className="flex items-center gap-1.5 text-rose-800 font-semibold">
                      <span className="material-symbols-outlined text-[16px] text-rose-600">error</span>
                      <span>Invalid Evidence ID{invalidIds.length === 1 ? '' : 's'} detected ({invalidIds.length})</span>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {invalidIds.map((evId) => (
                        <EvidenceChip
                          key={`invalid-${evId}`}
                          id={evId}
                          evidenceIndex={evidenceIndex}
                          onOpen={onViewEvidence}
                        />
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Part B: 5 Summary Metric Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
                {summaryCards.map((card) => {
                  const iconStyle = getCardIconStyle(card.tone);
                  return (
                    <div
                      key={card.key}
                      className="bg-surface-container-lowest rounded-xl p-4 shadow-xs border border-surface-container-high/50 flex flex-col items-center justify-center text-center"
                    >
                      <div className={`w-9 h-9 rounded-full flex items-center justify-center mb-2.5 ${iconStyle.wrap}`}>
                        <span
                          className="material-symbols-outlined text-[20px]"
                          style={{ fontVariationSettings: "'FILL' 1" }}
                        >
                          {iconStyle.icon}
                        </span>
                      </div>
                      <div className="font-headline-lg text-headline-lg font-bold text-on-surface tracking-tight break-words">
                        {card.stat}
                      </div>
                      <div className="font-body-sm text-xs font-medium text-on-surface-variant mt-1">
                        {card.label}
                      </div>
                      {card.sub && (
                        <div className="font-code-sm text-[11px] text-on-surface-variant/80 mt-0.5">
                          {card.sub}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Part C: 5 Expandable Detailed Checks (accordion) */}
              <div className="bg-surface-container-lowest rounded-xl shadow-xs border border-surface-container-high/40 p-6 flex flex-col gap-4">
                <div className="flex items-center justify-between pb-1">
                  <h3 className="font-headline-sm text-headline-sm text-on-surface font-semibold">
                    Detailed Validation Checks
                  </h3>
                  <span className="font-label-sm text-label-sm text-secondary uppercase tracking-wider font-semibold">
                    Evaluation Result
                  </span>
                </div>

                <div className="flex flex-col gap-2.5">
                  {accordionSections.map((section) => {
                    const isOpen = Boolean(expandedChecks[section.key]);
                    return (
                      <div
                        key={section.key}
                        className="rounded-xl bg-surface-container-low/60 border border-surface-container-high/50 overflow-hidden transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => toggleCheckExpand(section.key)}
                          className="w-full group flex items-center justify-between px-4 py-3.5 hover:bg-surface-container-low transition-colors cursor-pointer text-left gap-3"
                        >
                          <span className="font-body-md text-body-md text-on-surface font-medium">
                            {section.title}
                          </span>
                          <div className="flex items-center gap-2.5 shrink-0">
                            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium text-xs whitespace-nowrap ${section.pill.pillClass}`}>
                              <span
                                className={`material-symbols-outlined text-[16px] shrink-0 ${section.pill.iconClass}`}
                                style={{ fontVariationSettings: "'FILL' 1" }}
                              >
                                {section.pill.icon}
                              </span>
                              <span className="font-label-md text-label-md whitespace-nowrap">
                                {section.pill.label}
                              </span>
                            </span>
                            <span
                              className={`material-symbols-outlined text-on-surface-variant text-[18px] transition-transform ${
                                isOpen ? 'rotate-90 text-primary' : 'group-hover:translate-x-0.5'
                              }`}
                            >
                              chevron_right
                            </span>
                          </div>
                        </button>
                        {isOpen && (
                          <div className="px-4 py-3.5 border-t border-surface-container-high/40 bg-surface-container-lowest text-xs flex flex-col gap-2">
                            {section.renderContent()}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
