const schema = {
  "type": "object",
  "properties": {
    "incident_id": { "type": "string" },
    "hypotheses": {
      "type": "array",
      "minItems": 3,
      "maxItems": 3,
      "items": {
        "type": "object",
        "properties": {
          "rank": { "type": "integer" },
          "hypothesis": { "type": "string" },
          "supporting_evidence_ids": { "type": "array", "items": { "type": "string" } },
          "contradictory_evidence_ids": { "type": "array", "items": { "type": "string" } },
          "rationale": { "type": "string" },
          "uncertainty_and_limitations": { "type": "array", "items": { "type": "string" } },
          "confidence": { "type": "integer", "minimum": 0, "maximum": 100 },

"remediation_plan": {
  "type": "object",
  "properties": {
    "proposed_fix": { "type": "string" },
    "post_fix_verification": { "type": "array", "items": { "type": "string" } },
    "rollback_considerations": { "type": "array", "items": { "type": "string" } },
    "human_approval_required": { "type": "boolean" }
  },
  "required": ["proposed_fix", "human_approval_required"]
}
},
        "required": ["rank", "hypothesis", "supporting_evidence_ids", "contradictory_evidence_ids", "rationale", "uncertainty_and_limitations","confidence", "remediation_plan"]
      }
    },
    "human_review_required": { "type": "boolean" }
  },
  "required": ["incident_id", "hypotheses", "human_review_required"]
};