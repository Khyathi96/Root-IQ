import React, { useState, useEffect } from 'react';
import { fetchRawTelemetryForIncident, fetchEvidenceSummary } from '../services/evidenceService';
import { formatUtcDateTime } from '../pages/IncidentSelection';
import { getEvidenceLabel } from '../services/evidenceLabels';

export default function IncidentDetailsModal({ isOpen, onClose, incident }) {
  const [rawTelemetrySummary, setRawTelemetrySummary] = useState({});
  const [rawTelemetryTotal, setRawTelemetryTotal] = useState(0);
  const [canonicalTelemetrySummary, setCanonicalTelemetrySummary] = useState({});
  const [canonicalTelemetryTotal, setCanonicalTelemetryTotal] = useState(0);
  const [loadingTelemetry, setLoadingTelemetry] = useState(false);
  const [telemetryError, setTelemetryError] = useState(null);

  useEffect(() => {
    if (!isOpen || !incident?.incident_id) {
      setRawTelemetrySummary({});
      setRawTelemetryTotal(0);
      setCanonicalTelemetrySummary({});
      setCanonicalTelemetryTotal(0);
      setTelemetryError(null);
      setLoadingTelemetry(false);
      return;
    }
    let isMounted = true;
    setLoadingTelemetry(true);
    setTelemetryError(null);
    setRawTelemetrySummary({});
    setRawTelemetryTotal(0);
    setCanonicalTelemetrySummary({});
    setCanonicalTelemetryTotal(0);

    Promise.all([
      fetchRawTelemetryForIncident(incident.incident_id),
      fetchEvidenceSummary(incident.incident_id)
    ]).then(([rawRes, evRes]) => {
      if (!isMounted) return;
      if (rawRes.error) {
        setTelemetryError(rawRes.error.message || 'Failed to load raw telemetry');
      } else if (rawRes.data) {
        setRawTelemetryTotal(rawRes.data.length);
        const counts = {};
        rawRes.data.forEach(r => {
          const st = r.source_type || 'Unknown';
          counts[st] = (counts[st] || 0) + 1;
        });
        setRawTelemetrySummary(counts);
      }

      if (evRes.data) {
        setCanonicalTelemetryTotal(evRes.data.total || 0);
        setCanonicalTelemetrySummary(evRes.data.bySourceType || {});
      }
      setLoadingTelemetry(false);
    });
    return () => { isMounted = false; };
  }, [isOpen, incident?.incident_id]);

  if (!isOpen || !incident) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-on-background/50 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="relative w-full max-w-2xl bg-surface-container-lowest rounded-2xl shadow-2xl p-space-xl border border-surface-container flex flex-col gap-space-lg my-8 animate-in fade-in zoom-in-95 duration-150 max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between pb-space-sm border-b border-surface-container-high">
          <div className="flex items-center gap-space-sm">
            <div className="w-10 h-10 rounded-xl bg-error-container text-on-error-container flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[22px]">description</span>
            </div>
            <div className="flex flex-col">
              <h3 className="font-headline-md text-headline-md text-on-surface font-semibold">Incident Telemetry Details</h3>
              <span className="font-code-sm text-code-sm text-on-surface-variant">
                {incident.incident_id}
              </span>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
            type="button"
          >
            <span className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Real Database Incident Properties */}
        <div className="flex flex-col gap-space-xs">
          <span className="font-label-md text-label-md text-on-surface-variant uppercase tracking-wider font-semibold">
            Registered Incident Metadata (Supabase)
          </span>
          <div className="bg-surface-container-low rounded-xl p-space-md font-code-sm text-code-sm text-on-surface flex flex-col gap-1.5 divide-y divide-surface-container-high/40">
            <div className="flex justify-between py-1">
              <span className="text-secondary">Incident ID:</span>
              <span className="font-semibold text-primary">{incident.incident_id}</span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-secondary">Affected Service:</span>
              <span className="font-semibold">{incident.affected_service}</span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-secondary">Environment / Severity:</span>
              <span>{incident.environment || '—'} • <strong className="text-error">{incident.severity || '—'}</strong></span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-secondary">Incident Type:</span>
              <span className="capitalize">{incident.incident_type || '—'}</span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-secondary">Start Time:</span>
              <span>{formatUtcDateTime(incident.start_time)}</span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-secondary">End Time:</span>
              <span>{formatUtcDateTime(incident.end_time)}</span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-secondary">Baseline Window:</span>
              <span>
                {formatUtcDateTime(incident.baseline_window_start)} → {formatUtcDateTime(incident.baseline_window_end)}
              </span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-secondary">Incident Window:</span>
              <span>
                {formatUtcDateTime(incident.incident_window_start)} → {formatUtcDateTime(incident.incident_window_end)}
              </span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-secondary">Summary:</span>
              <span className="text-right max-w-xs text-on-surface">{incident.summary || '—'}</span>
            </div>
            <div className="flex justify-between gap-2 flex-wrap py-1">
              <span className="text-secondary">Operational Governance:</span>
              <span>
                {incident.synthetic_only ? 'Synthetic' : 'Live'} • {incident.human_review_required ? 'Review Req.' : 'No Review'} • {incident.automated_remediation_allowed ? 'Auto-Remediation Flag: True (Disabled in UI)' : 'No Auto-Remediation'}
              </span>
            </div>
            <div className="flex justify-between gap-2 flex-wrap py-1">
              <span className="text-secondary">Raw Telemetry Records:</span>
              <span className="text-right ml-auto">
                {loadingTelemetry ? (
                  'Loading...'
                ) : rawTelemetryTotal > 0 ? (
                  <>
                    {rawTelemetryTotal} records {Object.keys(rawTelemetrySummary).length > 0 && `(${Object.entries(rawTelemetrySummary).map(([k, v]) => `${v} ${getEvidenceLabel(k)}`).join(', ')})`}
                  </>
                ) : canonicalTelemetryTotal > 0 ? (
                  <>
                    {canonicalTelemetryTotal} records {Object.keys(canonicalTelemetrySummary).length > 0 && `(${Object.entries(canonicalTelemetrySummary).map(([k, v]) => `${v} ${getEvidenceLabel(k)}`).join(', ')})`}
                  </>
                ) : telemetryError ? (
                  <span className="text-error">{telemetryError}</span>
                ) : (
                  '0 records'
                )}
              </span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex justify-end pt-space-xs">
          <button
            onClick={onClose}
            className="px-space-xl py-space-sm rounded-xl bg-primary-container text-on-primary font-headline-sm text-headline-sm hover:bg-primary transition-colors cursor-pointer"
            type="button"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
