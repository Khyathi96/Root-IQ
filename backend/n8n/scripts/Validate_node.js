const resp = $input.first().json;
const full = $('Build Request').first().json.incident;
const completenessErrors = [];
const evidenceErrors = [];
let out;

// --- Parse model output ---
try {
  const steps = resp.steps || [];
  const modelStep = steps.filter(s => s.type === "model_output").pop();
  const text = modelStep.content.filter(c => c.type === "text").map(c => c.text).join("");
  out = JSON.parse(text);
} catch (e) {
  const msg = resp.error
    ? "AI model unavailable. Please try again later."
    : "Could not read or parse the model output";
  return [{ json: { valid: false, errors: [msg], completeness_errors: [msg], evidence_errors: [], raw: resp } }];
}

const evidenceList = Array.isArray(full.evidence) ? full.evidence : [];
const validIds = new Set(evidenceList.map(e => e.evidence_id));
const required = ["rank","hypothesis","supporting_evidence_ids","contradictory_evidence_ids","rationale","uncertainty_and_limitations"];

// --- Completeness checks (investigation level) ---
if (out.incident_id !== full.incident.incident_id) completenessErrors.push("incident_id mismatch");
if (!Array.isArray(out.hypotheses) || out.hypotheses.length !== 3) completenessErrors.push("Expected exactly 3 hypotheses");
if (out.human_review_required !== true) completenessErrors.push("human_review_required must be true");

const hyps = Array.isArray(out.hypotheses) ? out.hypotheses : [];
if (hyps.map(h => h.rank).sort((a,b)=>a-b).join(",") !== "1,2,3") completenessErrors.push("ranks must be 1,2,3");

// --- Evidence availability ---
if (evidenceList.length === 0) evidenceErrors.push("No canonical evidence records found for this incident");

// --- Per-hypothesis checks ---
hyps.forEach((h, i) => {
  const n = "Hypothesis " + (i + 1);
  required.forEach(k => { if (!(k in h)) completenessErrors.push(n + " missing " + k); });

  if (!h.hypothesis || typeof h.hypothesis !== "string") completenessErrors.push(n + ": missing hypothesis");
  if (!h.rationale || typeof h.rationale !== "string") completenessErrors.push(n + ": missing rationale");
  if (!Array.isArray(h.supporting_evidence_ids)) completenessErrors.push(n + ": supporting_evidence_ids must be an array");
  if (!Array.isArray(h.contradictory_evidence_ids)) completenessErrors.push(n + ": contradictory_evidence_ids must be an array");
  if (!Array.isArray(h.uncertainty_and_limitations) || h.uncertainty_and_limitations.length === 0) completenessErrors.push(n + ": missing uncertainty_and_limitations");

  // --- Confidence ---
  if (!Number.isInteger(h.confidence) || h.confidence < 0 || h.confidence > 100) completenessErrors.push(n + ": confidence must be a whole number from 0 to 100");

  // --- Remediation plan (all ranks: proposed_fix; rank 1 also needs verification and rollback) ---
  const rp = h.remediation_plan;
  if (!rp || typeof rp !== "object") completenessErrors.push(n + ": missing remediation_plan");
  else {
    if (typeof rp.proposed_fix !== "string" || !rp.proposed_fix.trim()) completenessErrors.push(n + ": remediation_plan.proposed_fix is empty");
    if (rp.human_approval_required !== true) completenessErrors.push(n + ": remediation_plan.human_approval_required must be true");
    if (h.rank === 1) {
      if (!Array.isArray(rp.post_fix_verification) || rp.post_fix_verification.length === 0) completenessErrors.push(n + ": remediation_plan.post_fix_verification must be a non-empty list");
      if (!Array.isArray(rp.rollback_considerations) || rp.rollback_considerations.length === 0) completenessErrors.push(n + ": remediation_plan.rollback_considerations must be a non-empty list");
    }
  }

  // --- Evidence ID checks (rationale, limitations, remediation plan) ---
  const s = Array.isArray(h.supporting_evidence_ids) ? h.supporting_evidence_ids : [];
  const c = Array.isArray(h.contradictory_evidence_ids) ? h.contradictory_evidence_ids : [];
  const text = (h.rationale || "") + " "
    + (Array.isArray(h.uncertainty_and_limitations) ? h.uncertainty_and_limitations : []).join(" ") + " "
    + JSON.stringify(h.remediation_plan || null);
  const inline = text.match(/EV-[A-Z0-9-]+-\d{3}/g) || [];
  const short = text.match(/\bEV-\d{3}\b/g) || [];
  [...new Set(short)].forEach(id => evidenceErrors.push("Abbreviated evidence ID " + id + " (" + n + "); use the full ID"));

  [...new Set([...s, ...c, ...inline])].forEach(id => {
    if (!validIds.has(id)) evidenceErrors.push("Evidence ID " + id + " not found (" + n + ")");
  });
  s.filter(id => c.includes(id)).forEach(id => evidenceErrors.push(n + " lists " + id + " in both lists"));
});

// --- Confidence ordering ---
const confByRank = [...hyps].sort((a, b) => a.rank - b.rank).map(h => h.confidence);
if (confByRank.length === 3 && confByRank.every(Number.isInteger) && !(confByRank[0] >= confByRank[1] && confByRank[1] >= confByRank[2])) completenessErrors.push("confidence must not increase as rank decreases");

const errors = [...new Set([...completenessErrors, ...evidenceErrors])];
return [{ json: { valid: errors.length === 0, errors, completeness_errors: completenessErrors, evidence_errors: evidenceErrors, rca: out } }];