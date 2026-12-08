# RootIQ – AI-Powered Root Cause Analysis Copilot

**An AI-powered incident investigation system designed to help engineers identify potential root causes through evidence-based reasoning and structured analysis.**

RootIQ aims to make incident investigation more systematic, transparent, and efficient by combining AI-driven hypothesis generation with evidence traceability, validation, and human oversight.

---

## 1. Problem Statement

When an application experiences performance degradation or failures, engineers often need to investigate information scattered across logs, deployment records, metrics, and service telemetry.

Identifying the actual cause can be time-consuming, particularly when multiple possible causes need to be evaluated.

RootIQ addresses this challenge by organizing incident evidence and using AI to generate and evaluate competing root-cause hypotheses.

## 2. Solution Overview

RootIQ processes incident information and generates **three competing root-cause hypotheses**, ranked according to their supporting evidence.

For each hypothesis, the system provides:

- A possible root cause.
- Supporting and contradicting Evidence IDs.
- Evidence-based rationale.
- Confidence score for prioritization.
- Uncertainty and limitations.
- Proposed remediation recommendations.
- Human approval requirement.

The objective is not to replace engineers, but to help them investigate incidents with better context and less guesswork.

## 3. Architecture

RootIQ follows a modular architecture with four primary components:

| Component | Responsibility |
|---|---|
| React Frontend | Incident selection, investigation trigger, RCA results, evidence exploration, and human review |
| Supabase / PostgreSQL | Stores incident metadata, canonical evidence, investigation outputs, and validation records |
| n8n | Orchestrates data retrieval, input preparation, AI requests, validation, and result persistence |
| Gemini API | Generates competing hypotheses, evidence-based reasoning, confidence scores, and remediation recommendations |

### Architecture Flow

1. The engineer selects an incident through the React interface.
2. The frontend triggers the n8n investigation workflow.
3. n8n retrieves incident details and canonical evidence from Supabase.
4. The workflow prepares structured input and sends it to Gemini.
5. Gemini generates three competing hypotheses in a predefined JSON structure.
6. The generated output passes through deterministic validation and evidence auditing.
7. Investigation results and validation records are stored in Supabase.
8. The frontend retrieves and displays the investigation results for engineer review.

**Architectural principle:**

- Supabase – Source of truth
- n8n – Workflow orchestration
- Gemini – AI analysis
- React – User interaction and presentation

## 4. Key Features

### Three Competing Hypotheses
Generates exactly three distinct root-cause hypotheses, ranked by available evidence.

### Evidence-Based Reasoning
Each hypothesis includes supporting and contradicting Evidence IDs, with a rationale explaining the relationship between the evidence and the proposed cause.

### Confidence-Based Ranking
Assigns individual confidence scores to help engineers prioritize which hypothesis to investigate first. These scores represent prioritization, not calibrated probabilities.

### Uncertainty Disclosure
Highlights missing evidence, limited telemetry, and other constraints instead of presenting unsupported conclusions as facts.

### Validation and Evidence Auditing
Uses structured output checks, Evidence ID verification, and an AI-assisted evidence assessment to identify unsupported or inconsistent reasoning.

### Remediation Recommendations
Provides proposed actions to help engineers investigate and address a confirmed cause. Recommendations require human approval.

### Human-in-the-Loop Review
Keeps the engineer involved in reviewing hypotheses, examining evidence, and approving remediation decisions.

### Investigation Persistence
Stores investigation outputs and validation records in Supabase for retrieval and review.

## 5. Technology Stack

| Area | Technologies |
|---|---|
| Frontend | React, TypeScript, Tailwind CSS |
| Workflow Orchestration | n8n |
| AI / LLM | Google Gemini API |
| Database | Supabase, PostgreSQL |
| Version Control | Git, GitHub |
| Hosting | Vercel (frontend deployment target) |

## 6. Project Structure

```text
Root-IQ/
│
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── services/
│   │   ├── dev/
│   │   └── tests/
│   ├── .env.example
│   ├── package.json
│   └── README.md
│
├── backend/
│   └── n8n/
│       ├── prompts/
│       ├── scripts/
│       └── workflows/
│
├── database/
│   └── supabase/
│       ├── documentation/
│       ├── sample-data/
│       └── schema/
│
├── docs/
│   ├── architecture/
│   ├── project-overview/
│   └── screenshots/
│
├── tests/
│   ├── evaluation/
│   ├── test-scenarios/
│   └── validation/
│
├── .gitignore
└── README.md
```

## 7. Getting Started

### Prerequisites

Before setting up RootIQ, ensure you have:

- Node.js and npm
- Access to a Supabase project
- An n8n instance
- A Google Gemini API key
- Git

### Frontend Setup

1. Clone the repository:

```bash
git clone https://github.com/Khyathi96/Root-IQ.git
```

2. Navigate to the frontend directory:

```bash
cd Root-IQ/frontend
```

3. Install dependencies:

```bash
npm install
```

4. Create a `.env` file using `.env.example` as a reference.

5. Configure the required environment variables:

```env
VITE_SUPABASE_URL=your-supabase-project-url
VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
N8N_WEBHOOK_URL=your-n8n-webhook-url
```

Configure any server-side secrets separately. Never expose private API keys or service-role credentials in frontend environment variables.

6. Start the development server:

```bash
npm run dev
```

### n8n Workflow Setup

1. Open your n8n instance.
2. Import the workflow JSON from:

```text
backend/n8n/workflows/
```

3. Configure the required Supabase and Gemini credentials in n8n.
4. Verify the Supabase table references and webhook configuration.
5. Activate the workflow when the configuration is complete.

### Database Setup

Refer to the database documentation and schema files under:

```text
database/supabase/
```

Configure the required Supabase tables and review the sample data before running an investigation.

## 8. Validation and Quality Checks

RootIQ incorporates multiple checks to improve the reliability of AI-generated investigation results.

- Structured output and schema validation.
- Verification of referenced Evidence IDs.
- Checks for inconsistent supporting and contradicting evidence.
- AI-assisted evidence assessment.
- Handling and storage of rejected investigation outputs.
- Human review before remediation approval.

These checks help identify unsupported conclusions and make investigation results more transparent.

## 9. Project Goals and Future Scope

Potential areas for further development include:

- Integration with additional observability and monitoring platforms.
- Support for more incident categories and service dependencies.
- Improved investigation evaluation using a broader set of test scenarios.
- Enhanced investigation history and reporting.
- Further improvements to evidence quality and AI reasoning reliability.

## 10. Core Principle

**The system advises. The engineer decides. The software enforces it.**

RootIQ is designed to make AI-assisted incident investigation useful while keeping evidence, transparency, and human judgment at the center.

---

## Acknowledgements

Built as a collaborative project by a four-member team bringing together development, DevOps, data analysis, and quality assurance perspectives.
