import React, { useState, useEffect } from 'react';
import EvidenceChip from '../components/EvidenceChip';
import { InvestigationErrorsBanner, DefensiveJsonbValue } from '../components/ValidationDetailsPanel';
import { fetchEvidenceForIncident } from '../services/evidenceService';
import { formatUtcDateTime } from './IncidentSelection';
import { getConfidenceMeta, isNonEmptyJsonb, parseJsonbField, splitCitations } from '../services/hypothesisUtils';
import {
  mapValidationStatusBadge,
  formatReportReviewSummary,
  buildRcaReportExports
} from '../services/validationDisplayUtils';
import { InlineLoadingState, InlineErrorState } from '../components/StatusStates';
import { getEvidenceLabel } from '../services/evidenceLabels';

export default function RCAReport({
  incident,
  investigationOutput,
  hypotheses: rawHypotheses,
  evidenceIndex: rawEvidenceIndex,
  latestReview,
  latestReviewError = null,
  validationErrors = null,
  validationErrorsError = null,
  onRestartInvestigation,
  onViewEvidence
}) {
  const hypotheses = Array.isArray(rawHypotheses) ? rawHypotheses : [];
  const evidenceIndex = rawEvidenceIndex || new Map();
  const [activeTab, setActiveTab] = useState('summary');
  const [isDownloadOpen, setIsDownloadOpen] = useState(false);
  const [realEvidence, setRealEvidence] = useState([]);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [evidenceError, setEvidenceError] = useState(null);

  const incidentId = incident?.incident_id || '—';

  const reviewSummary = formatReportReviewSummary(latestReview, latestReviewError, formatUtcDateTime);
  const reviewChipText = reviewSummary.chipText;
  const reviewChipClass = reviewSummary.chipClass;

  const validationBadge = mapValidationStatusBadge(
    validationErrors?.overall_validation_status,
    Boolean(validationErrors),
    Boolean(validationErrorsError)
  );
  const validatedAtDisplay = validationErrors?.validated_at
    ? formatUtcDateTime(validationErrors.validated_at)
    : '—';
  const validationSummaryText = validationErrors
    ? (validationErrors.validation_summary?.trim() || 'None reported')
    : 'Validation record not available';

  const parsedContradictions = parseJsonbField(validationErrors?.contradictions, null);
  const contradictionsList = Array.isArray(parsedContradictions) ? parsedContradictions : [];

  const parsedMissingInfo = parseJsonbField(validationErrors?.missing_information, null);
  const missingInfoList = Array.isArray(parsedMissingInfo) ? parsedMissingInfo : [];

  const parsedUnsupportedClaims = parseJsonbField(validationErrors?.unsupported_claims, null);
  const unsupportedClaimsList = Array.isArray(parsedUnsupportedClaims) ? parsedUnsupportedClaims : [];

  const hasRealInvestigation = Boolean(investigationOutput);
  const rank1 = hasRealInvestigation && hypotheses.length > 0 ? hypotheses[0] : null;

  const loadEvidence = () => {
    if (!incident?.incident_id) {
      setRealEvidence([]);
      setEvidenceError(null);
      setEvidenceLoading(false);
      return () => {};
    }
    let isMounted = true;
    setEvidenceLoading(true);
    setEvidenceError(null);
    fetchEvidenceForIncident(incident.incident_id).then(({ data, error }) => {
      if (!isMounted) return;
      if (error) {
        setRealEvidence([]);
        setEvidenceError(error);
      } else {
        setRealEvidence(data || []);
      }
      setEvidenceLoading(false);
    });
    return () => { isMounted = false; };
  };

  useEffect(() => {
    return loadEvidence();
  }, [incident?.incident_id]);

  const rank1ConfidenceMeta = getConfidenceMeta(rank1?.confidence);
  const rank1Plan = rank1?.remediation_plan || null;

  // Map rank 1 remediation_plan into action list (suggestions for human review only)
  const recommendedActionList = [];
  if (hasRealInvestigation && rank1Plan) {
    if (rank1Plan.proposed_fix) {
      recommendedActionList.push({
        title: rank1Plan.proposed_fix,
        subtext: rank1Plan.human_approval_required
          ? 'Proposed fix · Human approval required (human review only)'
          : 'Proposed fix (human review only)',
        priority: '—'
      });
    }
    rank1Plan.post_fix_verification.forEach((step) => {
      recommendedActionList.push({
        title: step,
        subtext: 'Verification step',
        priority: '—'
      });
    });
    rank1Plan.rollback_considerations.forEach((item) => {
      recommendedActionList.push({
        title: item,
        subtext: 'Rollback consideration',
        priority: '—'
      });
    });
  }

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

  // Rank 1 supporting evidence items via evidence index
  const supportingEvidenceItems = hasRealInvestigation
    ? (rank1?.supporting_evidence_ids || []).map((id) => {
        const row = evidenceIndex.get(id);
        return row || {
          evidence_id: id,
          source_type: null,
          service: null,
          event_timestamp: null,
          isMissing: true
        };
      })
    : realEvidence;

  const handleDownload = (format = 'json') => {
    setIsDownloadOpen(false);

    if (format === 'print') {
      window.print();
      return;
    }

    const invId = investigationOutput?.investigation_id;
    const outIdPrefix = invId ? String(invId).slice(0, 8) : 'export';
    const filename = `rootiq-${incidentId}-${outIdPrefix}.${format === 'json' ? 'json' : format === 'md' ? 'md' : 'txt'}`;

    // Gather evidence rows cited by hypotheses for real JSON exports
    const citedSet = new Set();
    hypotheses.forEach(h => {
      (h.supporting_evidence_ids || []).forEach(id => citedSet.add(String(id).trim()));
      (h.contradictory_evidence_ids || []).forEach(id => citedSet.add(String(id).trim()));
    });

    const citedEvidenceRows = Array.from(citedSet).map(id => evidenceIndex.get(id) || { evidence_id: id, missing: true });

    const exports = buildRcaReportExports({
      incident,
      investigationOutput,
      hypotheses,
      recommendedActions: recommendedActionList,
      citedEvidenceRows,
      latestReview,
      latestReviewError,
      validationErrors,
      validationErrorsError,
      formatUtcFn: formatUtcDateTime
    });

    const content = format === 'json' ? exports.json : format === 'md' ? exports.md : exports.txt;
    const mimeType = format === 'json' ? 'application/json' : format === 'md' ? 'text/markdown' : 'text/plain';

    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col w-full gap-space-xl max-w-6xl mx-auto">
      {/* Media print style rule hiding sidebar, header, and buttons */}
      <style>{`
        @media print {
          #sidebar-nav, header, button, .no-print {
            display: none !important;
          }
          main {
            padding-top: 0 !important;
            padding-bottom: 0 !important;
          }
        }
      `}</style>

      {/* Top Banner matching approved Stitch screen */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-space-md">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-space-md flex-wrap">
            <div className="w-7 h-7 rounded-full bg-blue-50 text-primary flex items-center justify-center shrink-0">
              <span
                className="material-symbols-outlined text-[20px]"
                style={{ fontVariationSettings: "'FILL' 1" }}
              >
                check_circle
              </span>
            </div>
            <h1 className="font-headline-xl text-headline-lg sm:text-headline-xl text-on-surface font-bold tracking-tight">
              {incidentId} • RCA Report Ready
            </h1>
            <span className="text-on-surface-variant font-body-md text-sm">
              Environment: {incident?.environment || '—'}
            </span>
            <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border ${reviewChipClass}`}>
              <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
              Review: {reviewChipText}
            </span>
            {(hasRealInvestigation || validationErrors || validationErrorsError) && (
              <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold ${validationBadge.badgeClass}`}>
                <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                Validation: {validationBadge.label}
              </span>
            )}
          </div>
          <p className="text-xs text-on-surface-variant font-medium mt-0.5">
            No automated remediation is performed.
          </p>
        </div>

        {/* Download Report Button with dropdown menu */}
        <div className="relative no-print">
          <button
            onClick={() => setIsDownloadOpen(!isDownloadOpen)}
            className="inline-flex items-center gap-space-sm px-space-lg py-2 rounded-lg bg-primary text-on-primary font-headline-sm text-headline-sm shadow-xs hover:bg-primary-container transition-all cursor-pointer font-semibold"
            type="button"
          >
            <span className="material-symbols-outlined text-[18px]">download</span>
            <span>Export Report</span>
            <span className="material-symbols-outlined text-[18px]">keyboard_arrow_down</span>
          </button>

          {isDownloadOpen && (
            <div className="absolute right-0 mt-1 w-52 bg-surface-container-lowest rounded-xl shadow-xl p-space-xs z-30 flex flex-col gap-1 border border-surface-container animate-in fade-in duration-100">
              <button
                onClick={() => handleDownload('json')}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-on-surface hover:bg-surface-container text-xs transition-colors text-left w-full cursor-pointer font-medium"
              >
                <span className="material-symbols-outlined text-[16px] text-primary">data_object</span>
                <span>JSON Bundle (.json)</span>
              </button>
              <button
                onClick={() => handleDownload('print')}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-on-surface hover:bg-surface-container text-xs transition-colors text-left w-full cursor-pointer font-medium"
              >
                <span className="material-symbols-outlined text-[16px] text-secondary">print</span>
                <span>Print / Save as PDF</span>
              </button>
              <button
                onClick={() => handleDownload('md')}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-on-surface hover:bg-surface-container text-xs transition-colors text-left w-full cursor-pointer font-medium"
              >
                <span className="material-symbols-outlined text-[16px] text-tertiary">description</span>
                <span>Markdown (.md)</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Investigation Errors Banner (shown only if investigation_outputs.errors is non-empty) */}
      <InvestigationErrorsBanner errors={investigationOutput?.errors} />

      {/* Horizontal Interactive Tab Navigation */}
      <div className="flex items-center gap-space-lg border-b border-surface-container-high/60 overflow-x-auto no-scrollbar pt-2">
        <button
          onClick={() => setActiveTab('summary')}
          className={`tab-btn pb-3 font-headline-sm text-headline-sm transition-colors relative cursor-pointer font-semibold ${
            activeTab === 'summary'
              ? "text-primary after:content-[''] after:absolute after:bottom-0 after:left-0 after:right-0 after:h-0.5 after:bg-primary"
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
          type="button"
        >
          Summary
        </button>

        <button
          onClick={() => setActiveTab('evidence')}
          className={`tab-btn pb-3 font-headline-sm text-headline-sm transition-colors relative cursor-pointer font-semibold ${
            activeTab === 'evidence'
              ? "text-primary after:content-[''] after:absolute after:bottom-0 after:left-0 after:right-0 after:h-0.5 after:bg-primary"
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
          type="button"
        >
          Evidence
        </button>

        <button
          onClick={() => setActiveTab('timeline')}
          className={`tab-btn pb-3 font-headline-sm text-headline-sm transition-colors relative cursor-pointer font-semibold ${
            activeTab === 'timeline'
              ? "text-primary after:content-[''] after:absolute after:bottom-0 after:left-0 after:right-0 after:h-0.5 after:bg-primary"
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
          type="button"
        >
          Timeline
        </button>

        <button
          onClick={() => setActiveTab('actions')}
          className={`tab-btn pb-3 font-headline-sm text-headline-sm transition-colors relative cursor-pointer font-semibold ${
            activeTab === 'actions'
              ? "text-primary after:content-[''] after:absolute after:bottom-0 after:left-0 after:right-0 after:h-0.5 after:bg-primary"
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
          type="button"
        >
          Actions
        </button>
      </div>

      {/* Tab 1: Summary */}
      {activeTab === 'summary' && (
        <div className="flex flex-col gap-space-lg">
          {/* Primary Root Cause Spotlight Callout */}
          <div className="p-space-xl rounded-xl bg-surface-container-lowest shadow-xs flex flex-col gap-space-xs border border-surface-container-high/40">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 text-primary">
                <span className="material-symbols-outlined text-[18px]">psychology</span>
                <span className="font-label-sm text-xs font-bold uppercase tracking-wider">
                  PRIMARY ROOT CAUSE
                </span>
              </div>
              {hasRealInvestigation && rank1ConfidenceMeta.hasValue && (
                <span className={`font-label-sm text-xs px-2.5 py-0.5 rounded-full font-semibold border whitespace-nowrap ${rank1ConfidenceMeta.badgeClass}`}>
                  Confidence: {rank1ConfidenceMeta.percentText} · {rank1ConfidenceMeta.tier}
                </span>
              )}
            </div>
            <p className="font-headline-md text-headline-sm md:text-headline-md text-on-surface font-semibold leading-relaxed break-words">
              {hasRealInvestigation ? (rank1?.hypothesis || 'No hypotheses available in investigation output.') : '—'}
            </p>
          </div>

          {/* Two-Column Grid: Key Findings & Recommended Actions */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-space-lg">
            {/* Left Column: Key Findings */}
            <div className="flex flex-col bg-surface-container-lowest rounded-xl p-space-xl shadow-xs border border-surface-container-high/40">
              <div className="flex items-center justify-between pb-space-md border-b border-surface-container-high/40">
                <div className="flex items-center gap-space-sm">
                  <span className="material-symbols-outlined text-primary text-[20px]">search_insights</span>
                  <h3 className="font-headline-md text-headline-sm font-semibold text-on-surface">Key Findings</h3>
                </div>
                <span className="font-label-sm text-xs text-on-surface-variant uppercase tracking-wider font-semibold">
                  OBSERVED
                </span>
              </div>
              <div className="flex flex-col gap-space-md pt-space-md">
                {hasRealInvestigation && rank1 ? (() => {
                  const cleanedRationale = rank1.rationale && rank1.rationale !== '—'
                    ? stripInlineEvidenceIds(rank1.rationale)
                    : null;
                  const limitations = Array.isArray(rank1.uncertainty_and_limitations)
                    ? rank1.uncertainty_and_limitations
                    : [];
                  return (
                    <div className="flex flex-col gap-3">
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <span className="w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 bg-primary text-on-primary">
                            {rank1.rank}
                          </span>
                          <span className="font-headline-sm text-sm text-on-surface font-semibold break-words leading-snug">
                            {rank1.hypothesis}
                          </span>
                        </div>
                        {rank1ConfidenceMeta.hasValue && (
                          <span
                            className={`font-label-sm text-[11px] px-2 py-0.5 rounded-full font-semibold border whitespace-nowrap shrink-0 ${rank1ConfidenceMeta.badgeClass}`}
                          >
                            {rank1ConfidenceMeta.percentText} · {rank1ConfidenceMeta.tier}
                          </span>
                        )}
                      </div>

                      {cleanedRationale && (
                        <div className="flex flex-col gap-1 pl-8">
                          <span className="font-label-sm text-[10px] uppercase tracking-wider text-on-surface-variant font-semibold">
                            Causal Rationale
                          </span>
                          <p className="font-body-sm text-xs text-on-surface-variant leading-relaxed break-words">
                            {cleanedRationale}
                          </p>
                        </div>
                      )}

                      {limitations.length > 0 && (
                        <div className="flex flex-col gap-1 pl-8">
                          <span className="font-label-sm text-[10px] uppercase tracking-wider text-on-surface-variant font-semibold">
                            Uncertainty & Limitations
                          </span>
                          <ul className="flex flex-col gap-1">
                            {limitations.map((lim, idx) => (
                              <li
                                key={idx}
                                className="flex items-start gap-1.5 text-xs text-on-surface-variant leading-relaxed"
                              >
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0 mt-1.5" />
                                <span className="break-words min-w-0">{stripInlineEvidenceIds(lim)}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  );
                })() : (
                  <div className="text-xs text-on-surface-variant italic py-2">
                    {hasRealInvestigation ? 'No hypotheses available in investigation output.' : '—'}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Remediation Plan (Rank 1 remediation_plan, human review only) */}
            <div className="flex flex-col bg-surface-container-lowest rounded-xl p-space-xl shadow-xs border border-surface-container-high/40">
              <div className="flex items-center justify-between pb-space-md border-b border-surface-container-high/40 gap-2 flex-wrap">
                <div className="flex items-center gap-space-sm">
                  <span className="material-symbols-outlined text-primary text-[20px]">build</span>
                  <h3 className="font-headline-md text-headline-sm font-semibold text-on-surface">Remediation Plan</h3>
                </div>
                {rank1Plan?.human_approval_required === true ? (
                  <span className="font-label-sm text-[11px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold whitespace-nowrap">
                    Human approval required
                  </span>
                ) : (
                  <span className="font-label-sm text-xs text-on-surface-variant uppercase tracking-wider font-semibold">
                    HUMAN REVIEW ONLY
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-space-md pt-space-md">
                {recommendedActionList.length > 0 ? (
                  recommendedActionList.map((action, idx) => (
                    <div key={idx} className="flex items-start gap-space-md">
                      <div className="w-5 h-5 rounded-full bg-blue-50 text-primary flex items-center justify-center shrink-0 mt-0.5">
                        <span className="material-symbols-outlined text-[14px]">check</span>
                      </div>
                      <div className="flex flex-col min-w-0">
                        <span className="font-headline-sm text-sm text-on-surface font-semibold break-words">
                          {action.title}
                        </span>
                        <span className="font-body-sm text-xs text-on-surface-variant break-words">
                          {action.subtext}
                        </span>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="text-xs text-on-surface-variant italic py-2">—</div>
                )}
              </div>
            </div>
          </div>

          {/* Validation & Human Review Sections (Requirements A, B, C) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
            {/* Section A/C: Validation */}
            <div className="lg:col-span-7 bg-surface-container-lowest rounded-xl p-space-xl shadow-xs flex flex-col gap-space-md border border-surface-container-high/40">
              <div className="flex items-center justify-between flex-wrap gap-2 pb-space-sm border-b border-surface-container-high/40">
                <div className="flex items-center gap-space-sm">
                  <span className="material-symbols-outlined text-primary text-[20px]">verified_user</span>
                  <h3 className="font-headline-md text-headline-sm font-semibold text-on-surface">
                    Validation
                  </h3>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${validationBadge.badgeClass}`}>
                    <span
                      className="material-symbols-outlined text-[14px]"
                      style={{ fontVariationSettings: "'FILL' 1" }}
                    >
                      {validationBadge.icon}
                    </span>
                    <span>{validationBadge.label}</span>
                  </span>
                  <span className="font-code-sm text-[11px] text-on-surface-variant">
                    Validated: <strong className="text-on-surface font-medium">{validatedAtDisplay}</strong>
                  </span>
                </div>
              </div>

              {validationErrorsError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                  {validationErrorsError?.message || String(validationErrorsError)}
                  {validationErrorsError?.hint ? ` ${validationErrorsError.hint}` : ''}
                </div>
              )}

              {!validationErrors ? (
                <div className="p-3 rounded-lg bg-surface-container-low border border-surface-container text-xs text-on-surface-variant">
                  Validation record not available
                </div>
              ) : (
                <div className="flex flex-col gap-space-md text-xs">
                  <div className="p-3 rounded-lg bg-surface-container-low border border-surface-container flex flex-col gap-1">
                    <span className="font-label-sm text-[11px] uppercase tracking-wider font-semibold text-on-surface-variant">
                      Validation Summary
                    </span>
                    <p className="text-on-surface leading-relaxed break-words">
                      {validationSummaryText}
                    </p>
                  </div>

                  {/* Contradictions */}
                  <div className="flex flex-col gap-1.5">
                    <span className="font-label-sm text-[11px] uppercase tracking-wider font-semibold text-on-surface-variant">
                      Contradictions
                    </span>
                    {!Array.isArray(parsedContradictions) && isNonEmptyJsonb(parsedContradictions) ? (
                      <DefensiveJsonbValue value={parsedContradictions} emptyText="None reported" />
                    ) : contradictionsList.length === 0 ? (
                      <span className="text-on-surface-variant italic">None reported</span>
                    ) : (
                      <ul className="flex flex-col gap-1.5">
                        {contradictionsList.map((item, idx) => {
                          const evIds = Array.isArray(item?.evidence_ids) ? item.evidence_ids : [];
                          return (
                            <li key={idx} className="p-2.5 rounded-lg bg-surface-container-low border border-surface-container flex flex-col gap-1.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {item?.rank != null && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[11px] font-semibold">
                                    Hypothesis #{item.rank}
                                  </span>
                                )}
                                {item?.assessment && (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold">
                                    {item.assessment}
                                  </span>
                                )}
                              </div>
                              {evIds.length > 0 && (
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
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  {/* Missing Information */}
                  <div className="flex flex-col gap-1.5">
                    <span className="font-label-sm text-[11px] uppercase tracking-wider font-semibold text-on-surface-variant">
                      Missing Information
                    </span>
                    {!Array.isArray(parsedMissingInfo) && isNonEmptyJsonb(parsedMissingInfo) ? (
                      <DefensiveJsonbValue value={parsedMissingInfo} emptyText="None reported" />
                    ) : missingInfoList.length === 0 ? (
                      <span className="text-on-surface-variant italic">None reported</span>
                    ) : (
                      <ul className="flex flex-col gap-1">
                        {missingInfoList.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-2 text-on-surface leading-relaxed">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0 mt-1.5" />
                            <span>{typeof item === 'string' ? item : JSON.stringify(item)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Unsupported Claims */}
                  <div className="flex flex-col gap-1.5">
                    <span className="font-label-sm text-[11px] uppercase tracking-wider font-semibold text-on-surface-variant">
                      Unsupported Claims
                    </span>
                    {!Array.isArray(parsedUnsupportedClaims) && isNonEmptyJsonb(parsedUnsupportedClaims) ? (
                      <DefensiveJsonbValue value={parsedUnsupportedClaims} emptyText="None reported" />
                    ) : unsupportedClaimsList.length === 0 ? (
                      <span className="text-on-surface-variant italic">None reported</span>
                    ) : (
                      <ul className="flex flex-col gap-1.5">
                        {unsupportedClaimsList.map((item, idx) => (
                          <li key={idx} className="p-2.5 rounded-lg bg-amber-50/40 border border-amber-200/80 flex items-start gap-2 flex-wrap">
                            {item?.rank != null && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[11px] font-semibold shrink-0">
                                Hypothesis #{item.rank}
                              </span>
                            )}
                            <span className="text-on-surface leading-relaxed">
                              {typeof item === 'string' ? item : (item?.claim || JSON.stringify(item))}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Section B: Human Review */}
            <div className="lg:col-span-5 bg-surface-container-lowest rounded-xl p-space-xl shadow-xs flex flex-col gap-space-md border border-surface-container-high/40">
              <div className="flex items-center justify-between flex-wrap gap-2 pb-space-sm border-b border-surface-container-high/40">
                <div className="flex items-center gap-space-sm">
                  <span className="material-symbols-outlined text-primary text-[20px]">how_to_reg</span>
                  <h3 className="font-headline-md text-headline-sm font-semibold text-on-surface">
                    Human Review
                  </h3>
                </div>
                <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${reviewChipClass}`}>
                  <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                  <span>{reviewChipText}</span>
                </span>
              </div>

              {latestReviewError ? (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">
                  Review status unavailable
                </div>
              ) : !latestReview ? (
                <div className="p-3 rounded-lg bg-surface-container-low border border-surface-container text-xs text-on-surface-variant">
                  Not yet reviewed
                </div>
              ) : (
                <div className="flex flex-col gap-3 text-xs">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="flex flex-col gap-0.5">
                      <span className="font-label-sm text-[11px] uppercase tracking-wider font-semibold text-on-surface-variant">
                        Decision
                      </span>
                      <span className="font-semibold text-on-surface">{reviewChipText}</span>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <span className="font-label-sm text-[11px] uppercase tracking-wider font-semibold text-on-surface-variant">
                        Reviewer
                      </span>
                      <span className="font-semibold text-on-surface">
                        {latestReview.reviewer_name || '—'}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col gap-0.5">
                    <span className="font-label-sm text-[11px] uppercase tracking-wider font-semibold text-on-surface-variant">
                      Reviewed At
                    </span>
                    <span className="font-code-sm text-on-surface">
                      {latestReview.created_at ? formatUtcDateTime(latestReview.created_at) : '—'}
                    </span>
                  </div>

                  <div className="flex flex-col gap-1">
                    <span className="font-label-sm text-[11px] uppercase tracking-wider font-semibold text-on-surface-variant">
                      Comments
                    </span>
                    <div className="p-2.5 rounded-lg bg-surface-container-low border border-surface-container text-on-surface leading-relaxed break-words">
                      {latestReview.comments?.trim() || 'None reported'}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Evidence (Rank 1 supporting evidence items via evidenceIndex) */}
      {activeTab === 'evidence' && (
        <div className="bg-surface-container-lowest rounded-xl p-space-xl shadow-xs flex flex-col gap-space-md border border-surface-container-high/40">
          <div className="flex items-center justify-between pb-space-sm border-b border-surface-container-high/60">
            <h3 className="font-headline-md text-headline-sm font-semibold text-on-surface">
              {hasRealInvestigation ? 'Primary Supporting Evidence Dossier' : 'Referenced Evidence Dossier'}
            </h3>
            <button
              onClick={() => onViewEvidence && onViewEvidence()}
              className="text-primary hover:underline font-label-md text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Inspect in Evidence Details Explorer</span>
              <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
            </button>
          </div>
          <div className="grid grid-cols-1 divide-y divide-surface-container-high/50 font-body-sm text-body-sm">
            {evidenceLoading && !hasRealInvestigation ? (
              <InlineLoadingState message="Loading evidence from Supabase..." minHeight="min-h-[120px]" />
            ) : evidenceError && !hasRealInvestigation ? (
              <InlineErrorState title="Unable to load evidence" error={evidenceError} onRetry={loadEvidence} />
            ) : supportingEvidenceItems.length > 0 ? (
              supportingEvidenceItems.map((item) => (
                <div
                  key={item.evidence_id}
                  onClick={() => !item.isMissing && onViewEvidence && onViewEvidence(item.evidence_id)}
                  className={`py-3 flex items-center justify-between flex-wrap gap-2 px-2 rounded-lg transition-colors ${item.isMissing ? '' : 'hover:bg-surface-container-low cursor-pointer'}`}
                >
                  <div className="flex items-center gap-3 flex-wrap min-w-0">
                    <EvidenceChip id={item.evidence_id} evidenceIndex={evidenceIndex} onOpen={onViewEvidence} />
                    {item.isMissing ? (
                      <span className="text-xs text-amber-700 italic">Evidence not found</span>
                    ) : (
                      <>
                        <span className="px-2 py-0.5 rounded-full bg-surface-container text-on-surface font-semibold text-xs capitalize">
                          {getEvidenceLabel(item.source_type) || '—'}
                        </span>
                        <span className="font-medium text-on-surface">{getEvidenceLabel(item.source_type) || '—'} · {item.service || '—'}</span>
                      </>
                    )}
                  </div>
                  <span className="text-on-surface-variant text-xs">
                    {item.event_timestamp ? formatUtcDateTime(item.event_timestamp) : '—'}
                  </span>
                </div>
              ))
            ) : (
              <div className="py-4 text-center text-on-surface-variant italic">
                No supporting evidence items linked.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Timeline */}
      {activeTab === 'timeline' && (
        <div className="bg-surface-container-lowest rounded-xl p-space-xl shadow-xs flex flex-col gap-space-md border border-surface-container-high/40">
          <h3 className="font-headline-md text-headline-sm font-semibold text-on-surface pb-space-sm border-b border-surface-container-high/60">
            Incident Sequence Timeline
          </h3>
          <div className="text-xs text-on-surface-variant italic py-2">—</div>
        </div>
      )}

      {/* Tab 4: Actions (Priority badges "—") */}
      {activeTab === 'actions' && (
        <div className="bg-surface-container-lowest rounded-xl p-space-xl shadow-xs flex flex-col gap-space-md border border-surface-container-high/40">
          <h3 className="font-headline-md text-headline-sm font-semibold text-on-surface pb-space-sm border-b border-surface-container-high/60">
            Action Item Tracker
          </h3>
          <div className="flex flex-col gap-3">
            {recommendedActionList.length > 0 ? (
              recommendedActionList.map((action, i) => (
                <div key={i} className="flex items-center justify-between gap-3 p-3 rounded-lg bg-surface-container-low border border-surface-container">
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span className="w-5 h-5 rounded border border-primary text-primary flex items-center justify-center text-xs font-bold shrink-0">
                      ✓
                    </span>
                    <div className="min-w-0">
                      <span className="font-semibold text-on-surface break-words">
                        {action.title}
                      </span>
                      <p className="text-xs text-on-surface-variant break-words">
                        {action.subtext}
                      </p>
                    </div>
                  </div>
                  <span
                    className="font-code-sm text-xs px-2 py-0.5 rounded bg-surface-container-high text-primary font-bold cursor-help shrink-0"
                    title="Not provided by the investigation engine"
                  >
                    —
                  </span>
                </div>
              ))
            ) : (
              <div className="py-4 text-center text-on-surface-variant italic text-xs">
                No remediation plan actions available.
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom restart link */}
      <div className="flex justify-end pt-space-xs">
        <button
          onClick={onRestartInvestigation}
          className="inline-flex items-center gap-1.5 text-xs text-on-surface-variant hover:text-primary transition-colors cursor-pointer font-medium"
          type="button"
        >
          <span className="material-symbols-outlined text-[16px]">refresh</span>
          <span>Start New Incident Investigation</span>
        </button>
      </div>
    </div>
  );
}
