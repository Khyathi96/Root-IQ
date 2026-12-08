/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useMemo } from 'react';
import Sidebar from './components/Sidebar';
import Header from './components/Header';
import { fetchInvestigationOutputById } from './services/investigationService';
import { getValidationByInvestigation } from './services/validationService';
import { fetchEvidenceForIncident } from './services/evidenceService';
import { parseHypotheses, buildEvidenceIndex, normalizeErrors } from './services/hypothesisUtils';

// The 8 Approved Google Stitch Screens
import IncidentSelection from './pages/IncidentSelection';
import InvestigationProgress from './pages/InvestigationProgress';
import InvestigationResults from './pages/InvestigationResults';
import EvidenceDetails from './pages/EvidenceDetails';
import ErrorState from './pages/ErrorState';
import EmptyState from './pages/EmptyState';
import HumanReview from './pages/HumanReview';
import RCAReport from './pages/RCAReport';

import ErrorBoundary from './components/ErrorBoundary';
import { getMissingConfigMessage } from './services/supabaseClient';
import { fetchIncidentById } from './services/incidentService';
import { getLatestReview } from './services/reviewService';
import { resolveScreenGuard, VALID_SCREENS } from './services/flowGuards';

export interface InvestigationState {
  status: 'idle' | 'running' | 'success' | 'error';
  investigationId: string | null;
  validationStatus: string | null;
  output: any | null;
  error: any | null;
  durationMs?: number | null;
}

const STORAGE_KEY = 'rootiq_active_investigation';

export default function App() {
  // Screen state can be: 'selection' | 'progress' | 'results' | 'evidence' | 'error' | 'empty' | 'human-review' | 'rca-report'
  const [currentScreen, setCurrentScreen] = useState('selection');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [selectedIncident, setSelectedIncident] = useState<any>(null);
  const [activeIncidentId, setActiveIncidentId] = useState<string | null>(null);

  // Human Review & Validation state
  const [latestReview, setLatestReview] = useState<any | null>(null);
  const [latestReviewError, setLatestReviewError] = useState<any | null>(null);
  const [validationErrors, setValidationErrors] = useState<any | null>(null);
  const [validationErrorsError, setValidationErrorsError] = useState<any | null>(null);

  // Missing env var state check
  const missingSupabaseMsg = getMissingConfigMessage();
  const [missingN8nUrl, setMissingN8nUrl] = useState<string | null>(null);

  // Check server-side N8N_WEBHOOK_URL status without VITE_N8N_WEBHOOK_URL
  useEffect(() => {
    let isMounted = true;
    fetch('/api/investigate/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!isMounted || !data) return;
        setMissingN8nUrl(
          data.configured
            ? null
            : 'Missing N8N_WEBHOOK_URL. Please set it in .env or AI Studio Secrets.'
        );
      })
      .catch(() => {
        // Ignore status check network errors; /api/investigate will report if unconfigured
      });
    return () => {
      isMounted = false;
    };
  }, []);

  // Canonical evidence and selection state
  const [canonicalEvidence, setCanonicalEvidence] = useState<any[]>([]);
  const [selectedEvidenceId, setSelectedEvidenceId] = useState<string | null>(null);
  const [selfTestSummary, setSelfTestSummary] = useState<any | null>(null);

  // Investigation orchestration state
  const [investigationState, setInvestigationState] = useState<InvestigationState>({
    status: 'idle',
    investigationId: null,
    validationStatus: null,
    output: null,
    error: null,
    durationMs: null
  });
  const [failureBanner, setFailureBanner] = useState<{
    title: string;
    errors: string[];
    hint?: string | null;
    message?: string | null;
  } | null>(null);

  const activeAbortControllerRef = useRef<AbortController | null>(null);
  const requestCounterRef = useRef<number>(0);
  const isRunningRef = useRef<boolean>(false);

  // Listen for ?selftest=1 completion to show results in UI when requested
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.search.includes('selftest=1')) return;
    if ((window as any).__ROOTIQ_SELFTEST__) {
      setSelfTestSummary((window as any).__ROOTIQ_SELFTEST__);
    }
    const handler = (e: Event) => {
      setSelfTestSummary((e as CustomEvent).detail);
    };
    window.addEventListener('rootiq-selftest-complete', handler);
    return () => window.removeEventListener('rootiq-selftest-complete', handler);
  }, []);

  // Restore active investigation from sessionStorage on mount
  useEffect(() => {
    let isMounted = true;
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        const incident_id = parsed.incident_id;
        const investigation_id = parsed.investigation_id;
        if (incident_id && investigation_id) {
          setActiveIncidentId(incident_id);
          Promise.all([
            fetchIncidentById(incident_id),
            fetchInvestigationOutputById(investigation_id),
            fetchEvidenceForIncident(incident_id),
            getLatestReview(investigation_id),
            getValidationByInvestigation(investigation_id)
          ]).then(([incRes, outRes, evRes, revRes, valRes]) => {
            if (!isMounted) return;
            if (incRes.data && outRes.data && !incRes.error && !outRes.error) {
              setSelectedIncident(incRes.data);
              setInvestigationState({
                status: 'success',
                investigationId: investigation_id,
                validationStatus: outRes.data.validation_status || null,
                output: outRes.data,
                error: null,
                durationMs: null
              });
              if (evRes.data) setCanonicalEvidence(evRes.data);
              if (revRes?.error) {
                setLatestReview(null);
                setLatestReviewError(revRes.error);
              } else {
                setLatestReview(revRes?.data || null);
                setLatestReviewError(null);
              }
              setValidationErrors(valRes?.data || null);
              setValidationErrorsError(valRes?.error || null);
              setCurrentScreen('results');
            } else {
              sessionStorage.removeItem(STORAGE_KEY);
              setActiveIncidentId(null);
              setCurrentScreen('selection');
            }
          }).catch((err) => {
            if (!isMounted) return;
            console.error('[RootIQ] Failed to restore session from sessionStorage:', err);
            sessionStorage.removeItem(STORAGE_KEY);
            setActiveIncidentId(null);
            setCurrentScreen('selection');
          });
        }
      }
    } catch (e) {
      console.error('[RootIQ] Error reading sessionStorage:', e);
    }
    return () => { isMounted = false; };
  }, []);

  // Sync browser back/forward history
  useEffect(() => {
    try {
      if (!window.history.state?.screen) {
        window.history.replaceState({ screen: 'selection' }, '', window.location.pathname + window.location.search);
      }
    } catch {
      // Ignore if iframe restricts history state
    }

    const handlePopState = (e: PopStateEvent) => {
      const target = e.state?.screen;
      if (target && VALID_SCREENS.includes(target)) {
        setCurrentScreen(target);
      } else {
        setCurrentScreen('selection');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const changeScreen = (screen: string) => {
    const nextScreen = VALID_SCREENS.includes(screen) ? screen : 'selection';
    try {
      window.history.pushState({ screen: nextScreen }, '', window.location.pathname + window.location.search);
    } catch (e) {
      // Ignore if iframe restricts history state
    }
    setCurrentScreen(nextScreen);
  };

  // Automatically load canonical evidence whenever selected incident changes (with stale guard & reset)
  useEffect(() => {
    setSelectedEvidenceId(null);
    if (!selectedIncident?.incident_id) {
      setCanonicalEvidence([]);
      return;
    }
    let isMounted = true;
    setCanonicalEvidence([]);
    fetchEvidenceForIncident(selectedIncident.incident_id).then(({ data, error }) => {
      if (!isMounted) return;
      if (!error && data) {
        setCanonicalEvidence(data);
      } else {
        setCanonicalEvidence([]);
      }
    });
    return () => { isMounted = false; };
  }, [selectedIncident?.incident_id]);

  // Compute canonical evidence index Map
  const evidenceIndex = useMemo(() => buildEvidenceIndex(canonicalEvidence), [canonicalEvidence]);

  // Parse hypotheses from investigation output
  const { hypotheses: parsedHypothesesList, error: hypothesesParseError } = useMemo(() => {
    return parseHypotheses(investigationState.output);
  }, [investigationState.output]);

  // Run Investigation handler - invoked exclusively on user button click (never inside automatic useEffect)
  const runInvestigation = async (id?: string | null) => {
    // Atomic double-click / concurrent trigger guard
    if (isRunningRef.current || investigationState.status === 'running') {
      console.warn('[RootIQ] Investigation is already running. Ignoring duplicate trigger.');
      return;
    }

    const targetIncidentId = id || selectedIncident?.incident_id;
    if (!targetIncidentId) {
      console.error('[RootIQ] Cannot run investigation without an incident.');
      return;
    }

    isRunningRef.current = true;
    setActiveIncidentId(targetIncidentId);

    // Cancel any previous in-flight request
    if (activeAbortControllerRef.current) {
      activeAbortControllerRef.current.abort();
    }

    const controller = new AbortController();
    activeAbortControllerRef.current = controller;
    const currentRequestId = ++requestCounterRef.current;
    const startTime = Date.now();

    // Clear previous rejection/failure banner when a new run starts
    setFailureBanner(null);

    // Set running state and navigate to progress screen
    setLatestReview(null);
    setLatestReviewError(null);
    setValidationErrors(null);
    setValidationErrorsError(null);
    setInvestigationState({
      status: 'running',
      investigationId: null,
      validationStatus: null,
      output: null,
      error: null,
      durationMs: null
    });
    setCurrentScreen('progress');

    try {
      // Step 1: Call server-side POST /api/investigate (browser never reads webhook URL directly)
      const res = await fetch('/api/investigate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ incident_id: targetIncidentId }),
        signal: controller.signal
      });

      const rawText = await res.text();
      let parsedBody: any = null;
      try {
        parsedBody = rawText && rawText.trim().length > 0 ? JSON.parse(rawText) : null;
      } catch {
        parsedBody = null;
      }

      // Verify request wasn't superseded or cancelled
      if (requestCounterRef.current !== currentRequestId || controller.signal.aborted) {
        if (requestCounterRef.current === currentRequestId) {
          isRunningRef.current = false;
        }
        console.log(`[RootIQ] Request #${currentRequestId} superseded or aborted.`);
        return;
      }

      // Handle 202 (still running) and 504 (timeout) with Retry ErrorState
      if (res.status === 202) {
        isRunningRef.current = false;
        setInvestigationState({
          status: 'error',
          investigationId: null,
          validationStatus: null,
          output: null,
          error: {
            message: 'Investigation is still running in the background. Please click Retry shortly to load results.',
            status: 202,
            hint: 'n8n returned HTTP 200 with an empty body and no Supabase record appeared within 30 seconds.',
            rawBody: rawText || null
          },
          durationMs: null
        });
        setCurrentScreen('error');
        return;
      }

      if (res.status === 504) {
        isRunningRef.current = false;
        setInvestigationState({
          status: 'error',
          investigationId: null,
          validationStatus: null,
          output: null,
          error: {
            message: parsedBody?.error || 'n8n timed out',
            status: 504,
            hint: parsedBody?.hint || null,
            rawBody: rawText || null
          },
          durationMs: null
        });
        setCurrentScreen('error');
        return;
      }

      // Non-JSON response on any status -> show generic banner and keep incident loaded
      if (!parsedBody) {
        isRunningRef.current = false;
        setFailureBanner({
          title: 'Investigation failed',
          errors: [],
          message: !res.ok
            ? `Investigation request failed (HTTP ${res.status}) with a non-JSON response. Please retry.`
            : 'Received an unexpected non-JSON response from the investigation service. Please retry.'
        });
        setInvestigationState({
          status: 'error',
          investigationId: null,
          validationStatus: null,
          output: null,
          error: {
            message: 'Non-JSON response from investigation webhook.',
            status: res.status,
            hint: null,
            rawBody: rawText || null
          },
          durationMs: null
        });
        setCurrentScreen('selection');
        return;
      }

      const firstItem = Array.isArray(parsedBody) ? parsedBody[0] : parsedBody;
      const unwrapped = firstItem?.json || firstItem?.data || firstItem?.output || firstItem?.body || firstItem;
      const item = Array.isArray(unwrapped) ? unwrapped[0] : unwrapped;

      const resolvedInvestigationId =
        item?.investigation_id ||
        item?.investigationId ||
        item?.investigationID ||
        firstItem?.investigation_id ||
        firstItem?.investigationId ||
        null;
      const investigationStatus =
        item?.investigation_status ??
        item?.investigationStatus ??
        firstItem?.investigation_status ??
        firstItem?.investigationStatus ??
        null;
      const rawErrors = item?.errors ?? firstItem?.errors ?? parsedBody?.errors ?? null;
      const normalizedErrorList = normalizeErrors(rawErrors);
      const n8nValidationStatus =
        item?.validation_status ??
        item?.validationStatus ??
        firstItem?.validation_status ??
        firstItem?.validationStatus ??
        null;

      // Treat investigation_status === "rejected" or null investigation_id (including HTTP 4xx) as failed
      if (investigationStatus === 'rejected' || !resolvedInvestigationId) {
        isRunningRef.current = false;
        const isProxyGenericError =
          !res.ok &&
          res.status >= 500 &&
          investigationStatus !== 'rejected' &&
          normalizedErrorList.length === 0 &&
          !('investigation_id' in (item || {}));

        setFailureBanner(
          isProxyGenericError
            ? {
                title: 'Investigation failed',
                errors: [],
                message: parsedBody?.error || parsedBody?.message || `Investigation request failed with HTTP ${res.status}.`
              }
            : {
                title: 'Investigation rejected: validation failed',
                errors: normalizedErrorList,
                hint: 'An Evidence ID cannot be both supporting and contradicting. Fix the investigation output and re-run.'
              }
        );
        setInvestigationState({
          status: 'error',
          investigationId: null,
          validationStatus: n8nValidationStatus,
          output: null,
          error: {
            message: 'Investigation rejected: validation failed',
            status: res.status,
            hint: 'An Evidence ID cannot be both supporting and contradicting. Fix the investigation output and re-run.',
            rawBody: rawText || null
          },
          durationMs: null
        });
        setCurrentScreen('selection');
        return;
      }

      if (!res.ok) {
        isRunningRef.current = false;
        const errMessage = parsedBody?.error || parsedBody?.message || `Investigation request failed with HTTP ${res.status}.`;
        setFailureBanner({
          title: 'Investigation failed',
          errors: normalizedErrorList,
          message: errMessage
        });
        setInvestigationState({
          status: 'error',
          investigationId: null,
          validationStatus: n8nValidationStatus,
          output: null,
          error: {
            message: errMessage,
            status: res.status,
            hint: parsedBody?.hint || null,
            rawBody: rawText || null
          },
          durationMs: null
        });
        setCurrentScreen('selection');
        return;
      }

      // Step 2: Always load row from Supabase investigation_outputs using investigation_id (no inline webhook fallback)
      const { data: outputRow, error: outputError } = await fetchInvestigationOutputById(String(resolvedInvestigationId));
      if (requestCounterRef.current !== currentRequestId || controller.signal.aborted) {
        if (requestCounterRef.current === currentRequestId) {
          isRunningRef.current = false;
        }
        return;
      }

      if (outputError || !outputRow) {
        isRunningRef.current = false;
        console.error('[RootIQ] Failed to fetch investigation_outputs row:', outputError);
        setInvestigationState({
          status: 'error',
          investigationId: String(resolvedInvestigationId),
          validationStatus: n8nValidationStatus,
          output: null,
          error: outputError,
          durationMs: null
        });
        setCurrentScreen('error');
        return;
      }

      // Step 3: Verify the row's incident_id equals the selected incident
      if (outputRow?.incident_id && outputRow.incident_id !== targetIncidentId) {
        isRunningRef.current = false;
        const mismatchError = {
          message: `Investigation output incident mismatch. Expected "${targetIncidentId}", but found "${outputRow.incident_id}".`,
          status: null,
          hint: 'The returned output record in database has a mismatched incident_id.',
          rawBody: JSON.stringify(outputRow, null, 2)
        };
        setInvestigationState({
          status: 'error',
          investigationId: String(resolvedInvestigationId),
          validationStatus: outputRow.validation_status ?? n8nValidationStatus ?? null,
          output: outputRow,
          error: mismatchError,
          durationMs: null
        });
        setCurrentScreen('error');
        return;
      }

      // Measure exact elapsed time from trigger to row loaded
      const durationMs = Date.now() - startTime;
      isRunningRef.current = false;

      const resolvedValidationStatus = outputRow?.validation_status ?? n8nValidationStatus ?? null;

      // Step 4: Success! Store row in state and save to sessionStorage
      setInvestigationState({
        status: 'success',
        investigationId: String(resolvedInvestigationId),
        validationStatus: resolvedValidationStatus,
        output: outputRow,
        error: null,
        durationMs
      });

      const effectiveIncidentId = outputRow?.incident_id || targetIncidentId;

      if (resolvedInvestigationId) {
        try {
          sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
            incident_id: effectiveIncidentId,
            investigation_id: String(resolvedInvestigationId)
          }));
        } catch (e) {
          console.error('[RootIQ] Failed to save to sessionStorage:', e);
        }

        // Load any existing review and validation_errors for this investigation with stale-response guard
        getLatestReview(resolvedInvestigationId).then(({ data, error }) => {
          if (requestCounterRef.current === currentRequestId && !controller.signal.aborted) {
            setLatestReview(data || null);
            setLatestReviewError(error || null);
          }
        }).catch((err) => {
          console.warn('[RootIQ] Failed loading latest review for investigation:', err);
          if (requestCounterRef.current === currentRequestId && !controller.signal.aborted) {
            setLatestReviewError(err || { message: 'Failed to load review status' });
          }
        });

        getValidationByInvestigation(resolvedInvestigationId).then(({ data, error }) => {
          if (requestCounterRef.current === currentRequestId && !controller.signal.aborted) {
            setValidationErrors(data || null);
            setValidationErrorsError(error || null);
          }
        }).catch((err) => {
          console.warn('[RootIQ] Failed loading validation_errors for investigation:', err);
        });
      }

      // Ensure evidence is loaded for the effective incident
      fetchEvidenceForIncident(effectiveIncidentId).then(({ data, error }) => {
        if (requestCounterRef.current === currentRequestId && !controller.signal.aborted && !error && data) {
          setCanonicalEvidence(data);
        }
      });
    } catch (err: any) {
      if (requestCounterRef.current !== currentRequestId || controller.signal.aborted) {
        if (requestCounterRef.current === currentRequestId) {
          isRunningRef.current = false;
        }
        return;
      }
      isRunningRef.current = false;
      console.error('[RootIQ] Unexpected error during runInvestigation:', err);
      setFailureBanner({
        title: 'Investigation failed',
        errors: [],
        message: err?.message || 'Network failure reaching the investigation service. Please check your connection and retry.'
      });
      setInvestigationState({
        status: 'error',
        investigationId: null,
        validationStatus: null,
        output: null,
        error: {
          message: err?.message || 'Unexpected error during investigation.',
          status: null,
          hint: null,
          rawBody: null
        },
        durationMs: null
      });
      setCurrentScreen('selection');
      return;
    }
  };

  // Abort handler
  const handleAbort = () => {
    isRunningRef.current = false;
    if (activeAbortControllerRef.current) {
      activeAbortControllerRef.current.abort();
      activeAbortControllerRef.current = null;
    }
    requestCounterRef.current++;
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch (e) {}
    setInvestigationState(prev => ({ ...prev, status: 'idle' }));
    changeScreen('selection');
  };

  const handleInvestigationComplete = () => {
    changeScreen('results');
  };

  const handleProceedToHumanReview = () => {
    changeScreen('human-review');
  };

  const handleSubmitHumanReview = (savedReview?: any) => {
    if (savedReview) {
      setLatestReview(savedReview);
      setLatestReviewError(null);
    }
    changeScreen('rca-report');
  };

  const handleViewEvidence = (evidenceId?: string) => {
    setSelectedEvidenceId(typeof evidenceId === 'string' && evidenceId ? evidenceId : null);
    changeScreen('evidence');
  };

  const handleBackToResults = () => {
    changeScreen('results');
  };

  const handleRestartInvestigation = () => {
    isRunningRef.current = false;
    if (activeAbortControllerRef.current) {
      activeAbortControllerRef.current.abort();
      activeAbortControllerRef.current = null;
    }
    requestCounterRef.current++;
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch (e) {}
    setLatestReview(null);
    setLatestReviewError(null);
    setValidationErrors(null);
    setValidationErrorsError(null);
    setCanonicalEvidence([]);
    setSelectedEvidenceId(null);
    setFailureBanner(null);
    setInvestigationState({
      status: 'idle',
      investigationId: null,
      validationStatus: null,
      output: null,
      error: null,
      durationMs: null
    });
    setSelectedIncident(null);
    setActiveIncidentId(null);
    changeScreen('selection');
  };

  const activeEnvError = missingSupabaseMsg || missingN8nUrl;

  const { screen: guardedScreen } = resolveScreenGuard({
    currentScreen,
    hasIncident: Boolean(selectedIncident || activeIncidentId),
    hasInvestigationOutput: Boolean(investigationState.output),
    isRunning: investigationState.status === 'running'
  });

  return (
    <div className="bg-background font-body-md text-on-surface antialiased min-h-screen flex flex-col">
      {/* Sidebar (Desktop fixed left 64, Mobile slide-over) */}
      <Sidebar
        currentScreen={guardedScreen}
        onNavigate={(screen: string) => {
          if (screen === 'selection') {
            handleRestartInvestigation();
          } else {
            changeScreen(screen);
          }
        }}
        isMobileOpen={isMobileMenuOpen}
        onCloseMobile={() => setIsMobileMenuOpen(false)}
      />

      {/* Main Container Area */}
      <div className="pl-0 lg:pl-64 flex flex-col min-h-screen">
        {/* Fixed Header */}
        <ErrorBoundary screenName="Header">
          <Header
            onToggleMobile={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            currentScreen={guardedScreen}
            selectedIncident={selectedIncident}
            investigationState={investigationState}
            rank1Hypothesis={parsedHypothesesList[0] || null}
            validationStatus={validationErrors?.overall_validation_status || investigationState.output?.validation_status || investigationState.validationStatus}
          />
        </ErrorBoundary>

        {/* Main Dynamic View Canvas with clean top clearance for the fixed header */}
        <main className="relative w-full min-h-screen bg-background px-4 sm:px-6 lg:px-space-2xl pt-24 pb-12 flex-1">
          {selfTestSummary && (
            <div className="mb-space-lg p-space-md rounded-xl bg-surface-container-lowest border border-primary/30 shadow-xs max-w-6xl mx-auto flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-headline-sm text-sm font-semibold text-on-surface">
                  Self-Test Results: {selfTestSummary.passed}/{selfTestSummary.total} Passed
                </span>
                <button
                  type="button"
                  onClick={() => setSelfTestSummary(null)}
                  className="text-xs text-primary hover:underline cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-xs font-code-sm">
                {selfTestSummary.results?.map((r: any, idx: number) => (
                  <div key={idx} className={r.pass ? 'text-emerald-700' : 'text-error font-semibold'}>
                    {r.pass ? '[PASS]' : '[FAIL]'} {r.description}
                  </div>
                ))}
              </div>
            </div>
          )}

          {failureBanner && (
            <div
              role="alert"
              className="mb-space-lg rounded-xl bg-surface-container-lowest border border-rose-200 border-l-4 border-l-rose-600 shadow-sm max-w-6xl mx-auto overflow-hidden"
            >
              {/* Alert Header */}
              <div className="flex items-start sm:items-center justify-between gap-space-md px-space-lg py-space-md bg-rose-50/70 border-b border-rose-100">
                <div className="flex items-center gap-space-sm min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[20px]">error</span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <span className="font-headline-sm text-headline-sm font-semibold text-rose-950">
                      {failureBanner.title}
                    </span>
                    {failureBanner.errors.length > 0 && (
                      <span className="font-label-sm text-[11px] px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200 font-semibold whitespace-nowrap">
                        {failureBanner.errors.length} {failureBanner.errors.length === 1 ? 'error' : 'errors'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-space-xs shrink-0">
                  {(selectedIncident?.incident_id || activeIncidentId) && (
                    <button
                      type="button"
                      disabled={investigationState.status === 'running'}
                      onClick={() => runInvestigation(selectedIncident?.incident_id || activeIncidentId)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-600 text-white hover:bg-rose-700 transition-colors text-xs font-semibold shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <span className="material-symbols-outlined text-[15px]">replay</span>
                      <span>Retry</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setFailureBanner(null)}
                    aria-label="Dismiss error banner"
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-rose-700/70 hover:text-rose-950 hover:bg-rose-100/80 transition-colors cursor-pointer"
                  >
                    <span className="material-symbols-outlined text-[18px]">close</span>
                  </button>
                </div>
              </div>

              {/* Alert Body */}
              <div className="p-space-lg flex flex-col gap-space-md">
                {failureBanner.message && (
                  <p className="font-body-md text-body-md text-on-surface leading-relaxed break-words">
                    {failureBanner.message}
                  </p>
                )}

                {failureBanner.errors.length > 0 && (
                  <ul className="flex flex-col gap-2 list-none p-0 m-0">
                    {failureBanner.errors.map((errItem, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2.5 rounded-lg bg-rose-50/60 border border-rose-200/70 px-space-md py-2.5 text-sm text-rose-950 min-w-0"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-600 shrink-0 mt-2"></span>
                        <span className="leading-relaxed break-words min-w-0 font-code-sm text-xs sm:text-[13px]">
                          {errItem}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                {failureBanner.hint && (
                  <div className="flex items-start gap-2 rounded-lg bg-amber-50/70 border border-amber-200/80 px-space-md py-2.5 text-xs text-amber-950">
                    <span className="material-symbols-outlined text-[16px] text-amber-700 shrink-0 mt-0.5">
                      info
                    </span>
                    <p className="font-medium leading-relaxed break-words min-w-0">
                      {failureBanner.hint}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeEnvError ? (
            <div className="p-space-2xl bg-error-container/40 border border-error/40 rounded-2xl max-w-2xl mx-auto my-12 text-on-error-container shadow-md">
              <div className="flex items-center gap-space-md mb-space-md font-bold text-error text-headline-lg">
                <span className="material-symbols-outlined text-[32px]">warning</span>
                <span>Missing Environment Configuration</span>
              </div>
              <p className="text-body-lg mb-space-lg leading-relaxed">
                {activeEnvError}
              </p>
              <div className="p-space-md bg-surface-container-lowest rounded-xl font-code-sm text-code-sm border border-outline-variant/30 text-on-surface">
                Check <code>.env</code> file or configure environment secrets in AI Studio.
              </div>
            </div>
          ) : (
            <>
              {guardedScreen === 'selection' && (
                <ErrorBoundary screenName="IncidentSelection">
                  <IncidentSelection
                    selectedIncident={selectedIncident}
                    isInvestigating={investigationState.status === 'running'}
                    onSelectIncident={(inc: any) => {
                      setSelectedIncident(inc);
                      setActiveIncidentId(inc ? inc.incident_id : null);
                    }}
                    onRunInvestigation={runInvestigation}
                    onViewEvidence={handleViewEvidence}
                  />
                </ErrorBoundary>
              )}

              {guardedScreen === 'progress' && (
                <ErrorBoundary screenName="InvestigationProgress">
                  <InvestigationProgress
                    incident={selectedIncident}
                    incidentId={selectedIncident ? selectedIncident.incident_id : (activeIncidentId || '—')}
                    investigationState={investigationState}
                    onComplete={handleInvestigationComplete}
                    onAbort={handleAbort}
                  />
                </ErrorBoundary>
              )}

              {guardedScreen === 'results' && (
                <ErrorBoundary screenName="InvestigationResults">
                  <InvestigationResults
                    incident={selectedIncident}
                    investigationState={investigationState}
                    investigationOutput={investigationState.output}
                    hypotheses={parsedHypothesesList}
                    hypothesesError={hypothesesParseError}
                    evidenceIndex={evidenceIndex}
                    canonicalEvidence={canonicalEvidence}
                    durationMs={investigationState.durationMs}
                    latestReview={latestReview}
                    validationErrors={validationErrors}
                    validationErrorsError={validationErrorsError}
                    onProceedToHumanReview={handleProceedToHumanReview}
                    onViewEvidence={handleViewEvidence}
                    onExportReport={() => changeScreen('rca-report')}
                  />
                </ErrorBoundary>
              )}

              {guardedScreen === 'evidence' && (
                <ErrorBoundary screenName="EvidenceDetails">
                  <EvidenceDetails
                    incident={selectedIncident}
                    investigationOutput={investigationState.output}
                    hypotheses={parsedHypothesesList}
                    evidenceIndex={evidenceIndex}
                    selectedEvidenceId={selectedEvidenceId}
                    onSelectEvidenceId={setSelectedEvidenceId}
                    onBackToResults={handleBackToResults}
                    onSelectIncident={() => changeScreen('selection')}
                  />
                </ErrorBoundary>
              )}

              {guardedScreen === 'error' && (
                <ErrorBoundary screenName="ErrorState">
                  <ErrorState
                    error={investigationState.error}
                    incidentId={selectedIncident ? selectedIncident.incident_id : (activeIncidentId || '—')}
                    service={selectedIncident ? selectedIncident.affected_service : '—'}
                    onRetry={() => runInvestigation(activeIncidentId)}
                    onBackToSelection={() => changeScreen('selection')}
                  />
                </ErrorBoundary>
              )}

              {guardedScreen === 'empty' && (
                <ErrorBoundary screenName="EmptyState">
                  <EmptyState
                    onSelectIncident={() => changeScreen('selection')}
                    onStartInvestigation={(inc: any) => {
                      if (inc) {
                        setSelectedIncident(inc);
                        setActiveIncidentId(inc.incident_id);
                        runInvestigation(inc.incident_id);
                      }
                    }}
                  />
                </ErrorBoundary>
              )}

              {guardedScreen === 'human-review' && (
                <ErrorBoundary screenName="HumanReview">
                  <HumanReview
                    incident={selectedIncident}
                    investigationOutput={investigationState.output}
                    hypotheses={parsedHypothesesList}
                    evidenceIndex={evidenceIndex}
                    latestReview={latestReview}
                    validationErrors={validationErrors}
                    validationErrorsError={validationErrorsError}
                    onBack={handleBackToResults}
                    onSubmitDecision={handleSubmitHumanReview}
                    onViewAllEvidence={() => handleViewEvidence()}
                    onViewEvidence={handleViewEvidence}
                  />
                </ErrorBoundary>
              )}

              {guardedScreen === 'rca-report' && (
                <ErrorBoundary screenName="RCAReport">
                  <RCAReport
                    incident={selectedIncident}
                    investigationOutput={investigationState.output}
                    hypotheses={parsedHypothesesList}
                    evidenceIndex={evidenceIndex}
                    latestReview={latestReview}
                    latestReviewError={latestReviewError}
                    validationErrors={validationErrors}
                    validationErrorsError={validationErrorsError}
                    onRestartInvestigation={handleRestartInvestigation}
                    onViewEvidence={handleViewEvidence}
                  />
                </ErrorBoundary>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
