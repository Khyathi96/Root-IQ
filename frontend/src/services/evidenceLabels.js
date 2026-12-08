export const EVIDENCE_TYPE_LABELS = {
  Deployment_Change: 'Deployment',
  Dependency_Signal: 'Dependency',
  Application_Log: 'Logs',
};

const NORMALIZED_EVIDENCE_TYPE_LABELS = {
  deployment_change: 'Deployment',
  dependency_signal: 'Dependency',
  application_log: 'Logs',
};

export function getEvidenceLabel(type) {
  if (type === null || type === undefined) return '';
  const key = String(type).trim();
  if (!key) return '';
  if (Object.prototype.hasOwnProperty.call(EVIDENCE_TYPE_LABELS, key)) {
    return EVIDENCE_TYPE_LABELS[key];
  }
  const normalizedKey = key.toLowerCase().replace(/[\s-]+/g, '_');
  if (Object.prototype.hasOwnProperty.call(NORMALIZED_EVIDENCE_TYPE_LABELS, normalizedKey)) {
    return NORMALIZED_EVIDENCE_TYPE_LABELS[normalizedKey];
  }
  return key.replace(/_/g, ' ');
}
