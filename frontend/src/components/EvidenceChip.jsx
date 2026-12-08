import React, { useState } from 'react';

/**
 * EvidenceChip component
 * Renders an evidence citation tag (e.g. EV-TEST-001-004).
 * If the evidence ID exists in evidenceIndex, it is clickable and navigates to that item.
 * If not found in canonical_evidence, marks it invalid and shows "Evidence not found" on click.
 *
 * @param {string} id - The evidence ID
 * @param {Map<string, object>} evidenceIndex - Map of known canonical evidence
 * @param {Function} [onOpen] - Callback when clicked (passes id)
 */
export default function EvidenceChip({ id, evidenceIndex, onOpen }) {
  const [showMissingNotice, setShowMissingNotice] = useState(false);

  if (!id) return null;

  const trimmedId = String(id).trim();
  const exists = Boolean(evidenceIndex && evidenceIndex.has(trimmedId));

  if (exists) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (onOpen) onOpen(trimmedId);
        }}
        className="inline-flex items-center gap-1 font-code-sm text-code-sm px-2 py-0.5 rounded bg-surface-container hover:bg-primary/10 text-primary hover:text-primary transition-colors cursor-pointer border border-surface-container-high/60 group font-medium"
        title={`View evidence: ${trimmedId}`}
      >
        <span>{trimmedId}</span>
        <span className="material-symbols-outlined text-[13px] opacity-60 group-hover:opacity-100 transition-opacity">
          open_in_new
        </span>
      </button>
    );
  }

  // Not found in canonical_evidence - mark invalid and reveal "Evidence not found" on click
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setShowMissingNotice((prev) => !prev);
      }}
      className="inline-flex items-center gap-1 font-code-sm text-code-sm px-2 py-0.5 rounded bg-rose-50 text-rose-800 border border-rose-300/80 font-medium cursor-pointer hover:bg-rose-100/80 transition-colors"
      title="Evidence not found"
      aria-label={`${trimmedId}: Evidence not found`}
    >
      <span className="material-symbols-outlined text-[13px] text-rose-600">warning</span>
      <span>{trimmedId}</span>
      {showMissingNotice && (
        <span className="text-[11px] font-sans font-semibold text-rose-700 ml-0.5">
          · Evidence not found
        </span>
      )}
    </button>
  );
}
