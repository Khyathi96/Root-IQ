/**
 * Pure Flow Guard & Stale-Response Utilities for RootIQ
 */

export const VALID_SCREENS = [
  'selection',
  'progress',
  'results',
  'evidence',
  'error',
  'empty',
  'human-review',
  'rca-report'
];

export const INCIDENT_REQUIRED_SCREENS = [
  'progress',
  'results',
  'evidence',
  'human-review',
  'rca-report'
];

export const INVESTIGATION_REQUIRED_SCREENS = [
  'results',
  'human-review',
  'rca-report'
];

/**
 * Resolves which screen should actually be rendered given current app state.
 * Guards against unknown screen names, missing incident, and direct navigation
 * to investigation screens when no investigation output exists.
 *
 * @param {object} params
 * @param {string} params.currentScreen
 * @param {boolean} params.hasIncident
 * @param {boolean} params.hasInvestigationOutput
 * @param {boolean} [params.isRunning]
 * @returns {{ screen: string, reason: string | null }}
 */
export function resolveScreenGuard({
  currentScreen,
  hasIncident,
  hasInvestigationOutput,
  isRunning = false
}) {
  if (!currentScreen || !VALID_SCREENS.includes(currentScreen)) {
    return { screen: 'selection', reason: 'unknown_screen' };
  }

  if (INCIDENT_REQUIRED_SCREENS.includes(currentScreen) && !hasIncident) {
    return { screen: 'empty', reason: 'missing_incident' };
  }

  if (
    INVESTIGATION_REQUIRED_SCREENS.includes(currentScreen) &&
    !hasInvestigationOutput &&
    !isRunning
  ) {
    return { screen: 'empty', reason: 'missing_investigation' };
  }

  return { screen: currentScreen, reason: null };
}

/**
 * Checks whether an async request is stale or aborted.
 *
 * @param {number} requestId
 * @param {number} activeRequestId
 * @param {boolean} [isAborted]
 * @returns {boolean}
 */
export function isStaleRequest(requestId, activeRequestId, isAborted = false) {
  return Boolean(isAborted || requestId !== activeRequestId);
}
