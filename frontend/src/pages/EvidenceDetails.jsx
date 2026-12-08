import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  fetchEvidenceForIncident,
  fetchRawTelemetryBySourceRecord
} from '../services/evidenceService';
import { formatUtcDateTime } from './IncidentSelection';
import {
  getEvidenceLinks,
  parseJsonbField,
  normalizeStringArray
} from '../services/hypothesisUtils';
import { InlineLoadingState, InlineErrorState } from '../components/StatusStates';
import { getEvidenceLabel } from '../services/evidenceLabels';

export default function EvidenceDetails({
  incident,
  investigationOutput,
  hypotheses: rawHypotheses,
  evidenceIndex: rawEvidenceIndex,
  selectedEvidenceId: propSelectedEvidenceId,
  onSelectEvidenceId,
  onBackToResults,
  onSelectIncident
}) {
  const safePropSelectedEvidenceId = typeof propSelectedEvidenceId === 'string' ? propSelectedEvidenceId : null;
  const hypotheses = Array.isArray(rawHypotheses) ? rawHypotheses : [];
  const evidenceIndex = rawEvidenceIndex || new Map();
  const [evidenceList, setEvidenceList] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [activeCategory, setActiveCategory] = useState('All');
  const [selectedEvidenceId, setSelectedEvidenceId] = useState(safePropSelectedEvidenceId);
  const [showLogModal, setShowLogModal] = useState(false);
  const [rawLogs, setRawLogs] = useState([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logError, setLogError] = useState(null);
  const [viewJsonObservation, setViewJsonObservation] = useState(false);

  const evidenceReqIdRef = useRef(0);
  const logsReqIdRef = useRef(0);

  // Sync prop changes for selectedEvidenceId
  useEffect(() => {
    if (safePropSelectedEvidenceId) {
      setSelectedEvidenceId(safePropSelectedEvidenceId);
    }
  }, [safePropSelectedEvidenceId]);

  // Load real evidence rows from Supabase with stale-response guard
  const loadEvidence = async () => {
    const reqId = ++evidenceReqIdRef.current;
    if (!incident?.incident_id) {
      setEvidenceList([]);
      setSelectedEvidenceId(null);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const { data, error: fetchErr } = await fetchEvidenceForIncident(incident.incident_id);
    if (reqId !== evidenceReqIdRef.current) return;

    if (fetchErr) {
      setError(fetchErr);
      setEvidenceList([]);
    } else {
      const items = data || [];
      setEvidenceList(items);
      if (items.length > 0) {
        if (safePropSelectedEvidenceId && items.some(e => e.evidence_id === safePropSelectedEvidenceId)) {
          setSelectedEvidenceId(safePropSelectedEvidenceId);
        } else if (!selectedEvidenceId || !items.some(e => e.evidence_id === selectedEvidenceId)) {
          setSelectedEvidenceId(items[0].evidence_id);
        }
      } else {
        setSelectedEvidenceId(null);
      }
    }
    setLoading(false);
  };

  useEffect(() => {
    setActiveCategory('All');
    setShowLogModal(false);
    setRawLogs([]);
    setLogError(null);
    loadEvidence();
  }, [incident?.incident_id]);

  // Compute distinct category tabs from real source_type values
  const categories = useMemo(() => {
    const counts = {};
    evidenceList.forEach((e) => {
      const type = e.source_type || 'Unknown';
      counts[type] = (counts[type] || 0) + 1;
    });

    const list = [{ id: 'All', label: `All (${evidenceList.length})` }];
    Object.entries(counts).forEach(([sourceType, count]) => {
      list.push({ id: sourceType, label: `${getEvidenceLabel(sourceType)} (${count})` });
    });
    return list;
  }, [evidenceList]);

  // Filter items by category
  const filteredItems = useMemo(() => {
    if (activeCategory === 'All') return evidenceList;
    return evidenceList.filter((e) => e.source_type === activeCategory);
  }, [evidenceList, activeCategory]);

  const selectedIndex = evidenceList.findIndex((e) => e.evidence_id === selectedEvidenceId);
  const selectedItem = evidenceList[selectedIndex >= 0 ? selectedIndex : 0] || null;

  const hasRealInvestigation = Boolean(investigationOutput && Array.isArray(hypotheses) && hypotheses.length > 0);

  // Map of hypotheses by rank
  const hypothesisByRank = useMemo(() => {
    const map = new Map();
    hypotheses.forEach(h => map.set(h.rank, h));
    return map;
  }, [hypotheses]);

  // Real bidirectional links for the currently selected evidence
  const selectedLinks = useMemo(() => {
    if (!hasRealInvestigation || !selectedItem?.evidence_id) return null;
    return getEvidenceLinks(selectedItem.evidence_id, hypotheses);
  }, [hasRealInvestigation, selectedItem?.evidence_id, hypotheses]);

  // Multi-line association descriptions for Associated Hypothesis callout
  const associatedHypothesisLines = useMemo(() => {
    if (!selectedLinks) return [];
    const lines = [];

    selectedLinks.supports.forEach((rank) => {
      const h = hypothesisByRank.get(rank);
      lines.push({
        type: 'support',
        badge: `Rank #${rank} Match`,
        badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        text: `Supports Hypothesis ${rank}: ${h?.hypothesis || 'Causal factor'}`
      });
    });

    selectedLinks.contradicts.forEach((rank) => {
      const h = hypothesisByRank.get(rank);
      lines.push({
        type: 'contradict',
        badge: 'Contradiction',
        badgeColor: 'bg-error-container text-error border-error/20',
        text: `Contradicts Hypothesis ${rank}: ${h?.hypothesis || 'Causal factor'}`
      });
    });

    selectedLinks.cited.forEach((rank) => {
      const h = hypothesisByRank.get(rank);
      lines.push({
        type: 'cited',
        badge: 'Referenced',
        badgeColor: 'bg-surface-container text-on-surface-variant border-surface-container-high',
        text: `Referenced in Hypothesis ${rank}: ${h?.hypothesis || 'Causal factor'}`
      });
    });

    if (lines.length === 0) {
      lines.push({
        type: 'none',
        badge: 'Not linked',
        badgeColor: 'bg-surface-container text-on-surface-variant border-surface-container-high',
        text: 'Not linked to any hypothesis'
      });
    }

    return lines;
  }, [selectedLinks, hypothesisByRank]);

  // Load raw telemetry when query logs modal is opened
  const handleOpenLogModal = async () => {
    const reqId = ++logsReqIdRef.current;
    setShowLogModal(true);
    setLogError(null);
    if (!selectedItem?.source_record_id || !incident?.incident_id) {
      setRawLogs([]);
      setLoadingLogs(false);
      return;
    }
    setLoadingLogs(true);
    setRawLogs([]);
    const { data, error: logErr } = await fetchRawTelemetryBySourceRecord(
      incident.incident_id,
      selectedItem.source_record_id
    );
    if (reqId !== logsReqIdRef.current) return;
    if (logErr) {
      console.error('[RootIQ] Failed to load raw logs:', logErr);
      setLogError(logErr.message || 'Failed to load raw telemetry records.');
      setRawLogs([]);
    } else {
      setRawLogs(data || []);
    }
    setLoadingLogs(false);
  };

  // Export audit downloads real fetched rows only
  const handleExportAudit = () => {
    if (!incident || evidenceList.length === 0) return;
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(evidenceList, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `root-iq-evidence-${incident.incident_id}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  // Safely parse observation jsonb
  const parsedObservation = useMemo(
    () => parseJsonbField(selectedItem?.observation, null),
    [selectedItem?.observation]
  );

  // Safely parse limitations jsonb
  const parsedLimitations = useMemo(
    () => parseJsonbField(selectedItem?.limitations, null),
    [selectedItem?.limitations]
  );

  // Generate a short preview of observation JSON
  const getObservationPreview = (obsRaw) => {
    const obs = parseJsonbField(obsRaw, null);
    if (!obs || typeof obs !== 'object' || Array.isArray(obs)) return '—';
    const entries = Object.entries(obs).filter(([_, v]) => typeof v !== 'object' && v !== null);
    if (entries.length === 0) {
      const keys = Object.keys(obs);
      return keys.length > 0 ? keys.slice(0, 3).map(k => `${k}: [data]`).join(' • ') : '—';
    }
    return entries.slice(0, 3).map(([k, v]) => `${k}: ${v}`).join(' • ');
  };

  const isRequestedEvidenceMissing = Boolean(
    !loading &&
    !error &&
    safePropSelectedEvidenceId &&
    evidenceList.length > 0 &&
    !evidenceList.some(e => e.evidence_id === safePropSelectedEvidenceId)
  );

  // Fallback state if no incident is selected
  if (!incident) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] bg-surface-container-lowest rounded-xl p-space-2xl border border-surface-container-high/40 text-center gap-space-md max-w-xl mx-auto my-12">
        <div className="w-12 h-12 rounded-full bg-surface-container-high text-primary flex items-center justify-center">
          <span className="material-symbols-outlined text-[26px]">find_in_page</span>
        </div>
        <div className="flex flex-col gap-1">
          <h2 className="font-headline-md text-headline-md text-on-surface font-semibold">
            No Incident Selected
          </h2>
          <p className="font-body-md text-body-md text-on-surface-variant">
            Please choose an incident on the Incident Selection page to inspect correlated telemetry artifacts.
          </p>
        </div>
        <button
          onClick={onSelectIncident}
          className="inline-flex items-center gap-2 px-space-xl py-space-sm rounded-lg bg-primary text-on-primary font-headline-sm text-headline-sm hover:bg-primary-container transition-all cursor-pointer font-semibold"
          type="button"
        >
          <span>Go to Incident Selection</span>
          <span className="material-symbols-outlined text-[18px]">arrow_forward</span>
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full">
      {/* Top Bar matching approved Stitch screen */}
      <div className="flex flex-col gap-space-sm pb-space-lg">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <button
            onClick={onBackToResults}
            className="inline-flex items-center gap-space-xs font-label-md text-label-md text-primary hover:text-surface-tint transition-colors group cursor-pointer"
            type="button"
          >
            <span className="material-symbols-outlined text-[18px] group-hover:-translate-x-0.5 transition-transform">
              arrow_back
            </span>
            <span>Back to Results</span>
          </button>

          <button
            type="button"
            onClick={handleExportAudit}
            disabled={evidenceList.length === 0}
            className="inline-flex items-center gap-space-xs px-space-md py-1.5 rounded-lg bg-surface-container-lowest text-on-surface hover:bg-surface-container font-headline-sm text-headline-sm shadow-xs transition-all border border-surface-container-high/60 cursor-pointer disabled:opacity-50 font-medium"
          >
            <span className="material-symbols-outlined text-[18px]">download</span>
            <span>Export Evidence ({evidenceList.length})</span>
          </button>
        </div>

        <div className="flex items-baseline justify-between mt-space-xs">
          <div>
            <h1 className="font-headline-xl text-headline-xl text-on-surface tracking-tight font-bold">
              Evidence Details
            </h1>
            <p className="font-body-md text-body-md text-on-surface-variant mt-0.5">
              Correlated telemetry and findings for {incident.incident_id}
            </p>
          </div>
        </div>
      </div>

      {/* Loading & Error States */}
      {loading && (
        <InlineLoadingState message="Loading canonical evidence from Supabase..." minHeight="min-h-[300px]" />
      )}

      {!loading && error && (
        <InlineErrorState
          title="Unable to load canonical evidence"
          error={error}
          onRetry={loadEvidence}
        />
      )}

      {isRequestedEvidenceMissing && (
        <div className="mb-space-md p-space-sm rounded-lg bg-amber-50 border border-amber-200 text-amber-900 flex items-center gap-2 text-xs font-medium">
          <span className="material-symbols-outlined text-[16px] text-amber-700">warning</span>
          <span>
            Requested citation <strong>{safePropSelectedEvidenceId}</strong>: Evidence not found in canonical_evidence for this incident.
          </span>
        </div>
      )}

      {/* Filter Category Navigation Tabs */}
      {!loading && !error && (
        <>
          <div className="flex items-center gap-space-sm overflow-x-auto pb-space-sm pt-space-xs select-none no-scrollbar">
            {categories.map((cat) => {
              const isActive = activeCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  onClick={() => setActiveCategory(cat.id)}
                  className={`px-space-md py-1.5 rounded-lg font-headline-sm text-headline-sm transition-all cursor-pointer whitespace-nowrap capitalize ${
                    isActive
                      ? 'bg-primary text-on-primary shadow-xs font-semibold'
                      : 'bg-surface-container-lowest text-on-surface-variant hover:text-on-surface hover:bg-surface-container shadow-xs border border-surface-container-high/40 font-medium'
                  }`}
                  type="button"
                >
                  {cat.label}
                </button>
              );
            })}
          </div>

          {evidenceList.length === 0 ? (
            <div className="p-space-2xl bg-surface-container-lowest rounded-xl border border-surface-container-high/40 text-center text-on-surface-variant my-6">
              No evidence records found for incident {incident.incident_id} in canonical_evidence table.
            </div>
          ) : (
            /* Main Split Layout */
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-space-xl mt-space-lg items-start">
              {/* Left Column: Master Evidence List (7 cols) */}
              <div className="xl:col-span-7 flex flex-col gap-space-sm xl:max-h-[650px] xl:overflow-y-auto pr-1">
                {filteredItems.map((item, idx) => {
                  const isSelected = selectedItem?.evidence_id === item.evidence_id;
                  const itemLinks = hasRealInvestigation
                    ? getEvidenceLinks(item.evidence_id, hypotheses)
                    : null;

                  return (
                    <div
                      key={item.evidence_id}
                      onClick={() => {
                        setSelectedEvidenceId(item.evidence_id);
                        if (onSelectEvidenceId) onSelectEvidenceId(item.evidence_id);
                      }}
                      className={`group relative flex flex-col sm:flex-row items-start sm:items-center justify-between p-space-md rounded-xl shadow-xs transition-all cursor-pointer border gap-space-xs sm:gap-space-sm ${
                        isSelected
                          ? 'border-primary/50 bg-surface-container-lowest shadow-sm ring-1 ring-primary/20'
                          : 'border-surface-container-high/40 bg-surface-container-lowest hover:border-surface-container-high'
                      }`}
                    >
                      <div className="flex flex-wrap sm:flex-nowrap items-center gap-space-xs sm:gap-space-sm min-w-0 pr-space-xs flex-1">
                        <div className="flex items-center gap-space-xs shrink-0">
                          <span className="font-code-sm text-code-sm font-semibold text-primary px-2 py-1 rounded bg-blue-50 border border-blue-100/60 whitespace-nowrap sm:min-w-[148px] text-center">
                            {item.evidence_id}
                          </span>
                          <span className="font-label-sm text-label-sm px-2 py-0.5 rounded-full font-semibold bg-surface-container text-primary capitalize whitespace-nowrap sm:w-[92px] text-center">
                            {getEvidenceLabel(item.source_type)}
                          </span>
                        </div>
                        <div className="flex flex-col min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-headline-sm text-headline-sm text-on-surface truncate font-semibold">
                              {item.service || '—'}
                            </span>
                            {/* Small badge showing supporting or contradictory relationship */}
                            {itemLinks && itemLinks.supports.length > 0 && (
                              <span className="font-code-sm text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">
                                Rank #{itemLinks.supports[0]} Match
                              </span>
                            )}
                            {itemLinks && itemLinks.contradicts.length > 0 && (
                              <span className="font-code-sm text-[10px] font-semibold px-1.5 py-0.5 rounded bg-error-container text-error border border-error/20 whitespace-nowrap">
                                Contradiction
                              </span>
                            )}
                            {itemLinks && itemLinks.cited.length > 0 && itemLinks.supports.length === 0 && itemLinks.contradicts.length === 0 && (
                              <span className="font-code-sm text-[10px] font-semibold px-1.5 py-0.5 rounded bg-surface-container text-on-surface-variant border border-surface-container-high whitespace-nowrap">
                                Referenced
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-space-xs sm:gap-space-sm shrink-0 w-full sm:w-auto pt-1.5 sm:pt-0 border-t sm:border-t-0 border-surface-container-high/30">
                        <span className="font-code-sm text-code-sm text-on-surface-variant leading-tight tracking-tight whitespace-nowrap">
                          {item.event_timestamp ? formatUtcDateTime(item.event_timestamp) : '—'}
                        </span>
                        <button
                          type="button"
                          className={`px-3.5 py-1.5 rounded-lg font-label-md text-label-md transition-all font-semibold cursor-pointer ${
                            isSelected
                              ? 'bg-primary text-on-primary shadow-xs'
                              : 'bg-surface-container-low text-on-surface hover:bg-surface-container border border-surface-container-high/50'
                          }`}
                        >
                          Inspect
                        </button>
                      </div>
                    </div>
                  );
                })}

                {/* Bottom Summary Banner */}
                <div className="mt-space-sm p-space-md rounded-xl bg-surface-container-low flex items-center justify-between text-on-surface-variant border border-surface-container-high/40 flex-wrap gap-2">
                  <div className="flex items-center gap-space-sm">
                    <span className="material-symbols-outlined text-[18px] text-primary">info</span>
                    <span className="font-body-sm text-body-sm">
                      {evidenceList.length} telemetry artifact{evidenceList.length === 1 ? '' : 's'} ingested for {incident.incident_id}
                    </span>
                  </div>
                </div>
              </div>

              {/* Right Column: Evidence Inspection Card */}
              {selectedItem && (
                <div className="xl:col-span-5 flex flex-col gap-space-md">
                  {/* Primary Inspection Container */}
                  <div className="bg-surface-container-lowest rounded-xl p-space-xl shadow-xs flex flex-col gap-space-lg border border-surface-container-high/40">
                    {/* Header Section */}
                    <div className="flex items-start justify-between">
                      <div className="flex flex-col">
                        <div className="flex items-center gap-space-sm">
                          <span className="font-headline-md text-headline-md text-on-surface font-semibold">
                            Evidence {selectedItem.evidence_id}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-blue-50 text-primary font-label-sm text-label-sm font-semibold border border-blue-100">
                            {selectedItem.quality_status || '—'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Metric Metadata Details Table (Bound to Real Supabase columns) */}
                    <div className="grid grid-cols-1 divide-y divide-surface-container-high/40 text-sm">
                      <div className="flex items-center justify-between gap-2 flex-wrap py-2">
                        <span className="text-on-surface-variant">Evidence ID</span>
                        <span className="font-code-sm font-semibold text-primary break-all">{selectedItem.evidence_id}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 flex-wrap py-2">
                        <span className="text-on-surface-variant">Service</span>
                        <span className="font-semibold text-on-surface">{selectedItem.service || '—'}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 flex-wrap py-2">
                        <span className="text-on-surface-variant">Source Type</span>
                        <span className="font-code-sm text-code-sm text-on-surface capitalize">{getEvidenceLabel(selectedItem.source_type) || '—'}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 flex-wrap py-2">
                        <span className="text-on-surface-variant">Timestamp</span>
                        <span className="font-code-sm text-code-sm text-on-surface">
                          {selectedItem.event_timestamp ? formatUtcDateTime(selectedItem.event_timestamp) : '—'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 flex-wrap py-2">
                        <span className="text-on-surface-variant">Quality Status</span>
                        <span className="font-code-sm text-code-sm font-medium text-primary">
                          {selectedItem.quality_status || '—'}
                        </span>
                      </div>
                    </div>

                    {/* Observation JSON View Toggle & Generic Key/Value Table */}
                    <div className="flex flex-col gap-2 pt-1 border-t border-surface-container-high/40">
                      <div className="flex items-center justify-between">
                        <span className="font-label-sm text-label-sm text-on-surface-variant uppercase font-semibold">
                          Observation Payload
                        </span>
                        <button
                          type="button"
                          onClick={() => setViewJsonObservation(!viewJsonObservation)}
                          className="font-code-sm text-xs text-primary hover:underline cursor-pointer"
                        >
                          {viewJsonObservation ? 'View Table' : 'View JSON'}
                        </button>
                      </div>

                      {viewJsonObservation ? (
                        <pre className="bg-surface-container-low p-space-sm rounded-lg text-xs font-code-sm text-on-surface overflow-x-auto max-h-48 border border-surface-container">
                          {JSON.stringify(parsedObservation ?? null, null, 2)}
                        </pre>
                      ) : (
                        <div className="bg-surface-container-low rounded-lg p-space-sm divide-y divide-surface-container-high/40 text-xs font-code-sm max-h-48 overflow-y-auto border border-surface-container">
                          {parsedObservation && typeof parsedObservation === 'object' && !Array.isArray(parsedObservation) && Object.keys(parsedObservation).length > 0 ? (
                            Object.entries(parsedObservation).map(([k, v]) => (
                              <div key={k} className="flex justify-between py-1 gap-2">
                                <span className="text-secondary font-medium shrink-0">{k}:</span>
                                <span className="text-right text-on-surface break-all">
                                  {typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '—')}
                                </span>
                              </div>
                            ))
                          ) : (
                            <span className="text-on-surface-variant italic">
                              {parsedObservation ? String(parsedObservation) : '—'}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Limitations (jsonb rendered safely as list or "—") */}
                    <div className="flex flex-col gap-1 pt-1 border-t border-surface-container-high/40">
                      <span className="font-label-sm text-label-sm text-on-surface-variant uppercase font-semibold">
                        Limitations
                      </span>
                      {(() => {
                        if (!parsedLimitations) {
                          return <span className="text-xs text-on-surface-variant">—</span>;
                        }
                        if (Array.isArray(parsedLimitations) || typeof parsedLimitations === 'string') {
                          const list = normalizeStringArray(parsedLimitations);
                          return list.length > 0 ? (
                            <ul className="list-disc pl-4 text-xs text-on-surface space-y-0.5">
                              {list.map((lim, i) => <li key={i}>{lim}</li>)}
                            </ul>
                          ) : (
                            <span className="text-xs text-on-surface-variant">—</span>
                          );
                        }
                        if (typeof parsedLimitations === 'object' && Object.keys(parsedLimitations).length > 0) {
                          return (
                            <pre className="bg-surface-container-low p-2 rounded text-xs font-code-sm text-on-surface overflow-x-auto">
                              {JSON.stringify(parsedLimitations, null, 2)}
                            </pre>
                          );
                        }
                        return <span className="text-xs text-on-surface-variant">—</span>;
                      })()}
                    </div>

                    {/* Associated Hypothesis Callout */}
                    {hasRealInvestigation && (
                      <div className="rounded-xl bg-surface-container-low p-space-md flex flex-col gap-space-xs border border-surface-container">
                        <div className="flex items-center justify-between">
                          <span className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant font-bold">
                            ASSOCIATED HYPOTHESIS
                          </span>
                          <span className={`font-label-sm text-label-sm px-2 py-0.5 rounded-full font-bold border ${associatedHypothesisLines[0]?.badgeColor}`}>
                            {associatedHypothesisLines[0]?.badge}
                          </span>
                        </div>
                        <div className="flex flex-col gap-1.5 mt-1">
                          {associatedHypothesisLines.map((line, idx) => (
                            <p key={idx} className="font-body-sm text-body-sm text-on-surface leading-relaxed">
                              {line.text}
                            </p>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Action Buttons */}
                    <div className="flex items-center gap-space-sm pt-space-xs">
                      <button
                        type="button"
                        onClick={handleOpenLogModal}
                        className="w-full py-2 rounded-lg bg-primary text-on-primary hover:bg-surface-tint transition-all font-headline-sm text-headline-sm flex items-center justify-center gap-1.5 shadow-xs cursor-pointer font-semibold"
                      >
                        <span className="material-symbols-outlined text-[18px]">find_in_page</span>
                        <span>Query Raw Telemetry Logs</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Query Logs Modal with Real Supabase raw_telemetry */}
      {showLogModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-on-background/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-xl bg-surface-container-lowest rounded-xl p-space-xl shadow-xl flex flex-col gap-space-md border border-surface-container max-h-[85vh] overflow-hidden">
            <div className="flex items-center justify-between pb-2 border-b border-surface-container-high">
              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-primary text-[20px]">data_object</span>
                <span className="font-headline-sm text-headline-sm text-on-surface font-semibold">
                  Raw Telemetry Records
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowLogModal(false)}
                className="text-on-surface-variant hover:text-on-surface cursor-pointer p-1"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <div className="flex items-center justify-between text-xs font-code-sm text-on-surface-variant">
              <span>Source Record: <strong className="text-primary">{selectedItem?.source_record_id || '—'}</strong></span>
              <span>{rawLogs.length} raw record{rawLogs.length === 1 ? '' : 's'}</span>
            </div>

            <div className="bg-surface-container-low rounded-lg p-space-md overflow-y-auto max-h-96 font-code-sm text-xs border border-surface-container">
              {loadingLogs ? (
                <div className="flex items-center justify-center py-8">
                  <span className="inline-block w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin"></span>
                  <span className="ml-2 text-on-surface-variant">Fetching logs from raw_telemetry...</span>
                </div>
              ) : logError ? (
                <div className="p-space-sm bg-error-container/40 text-error rounded-lg border border-error/30">
                  Failed to load raw telemetry: {logError}
                </div>
              ) : rawLogs.length > 0 ? (
                <pre className="text-on-surface whitespace-pre-wrap leading-relaxed">
                  {JSON.stringify(rawLogs, null, 2)}
                </pre>
              ) : (
                <div className="text-on-surface-variant text-center py-6 italic">
                  No matching rows found in raw_telemetry for source_record_id: {selectedItem?.source_record_id || 'none'}
                </div>
              )}
            </div>

            <div className="flex justify-end pt-2 border-t border-surface-container-high/60">
              <button
                type="button"
                onClick={() => setShowLogModal(false)}
                className="px-4 py-1.5 rounded-lg bg-surface-container-low text-on-surface hover:bg-surface-container font-headline-sm text-sm border border-surface-container font-medium cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
