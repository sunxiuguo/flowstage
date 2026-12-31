# FlowStage

**Semantic node-graph diff, 10-rule production security gate, and Staging → Production promotion for self-hosted n8n workflows.**

[**Live Browser Workbench →**](https://sunxiuguo.github.io/flowstage/) · [**GitHub Action**](#3-github-action) · [**CLI**](#2-cli) · [**Security Rules**](#10-production--security-redlines) · [**48h Setup Sprint**](#need-a-48h-fixed-price-setup--zero-downtime-migration-sprint-299450)

> **Trademark Disclaimer:** FlowStage is an independent open-source project and is not affiliated with or endorsed by n8n GmbH.

![FlowStage Desktop Semantic Graph Diff](docs/assets/flowstage-workbench-diff.png)

---

## Why FlowStage

When you export an n8n workflow to Git, nudging nodes on the canvas or saving a tiny prompt tweak creates a **400–800 line raw JSON diff** full of `position`, `versionId`, `updatedAt`, and escaped `\n` strings. Reviewers glaze over—and broken AI system prompts, hardcoded `sk-live-` keys, staging URLs, or unauthenticated webhooks slip straight into production.

Meanwhile, n8n's official Environments / Git Source Control requires **n8n Business (Self-Hosted, €667/mo billed annually / €800/mo monthly; Enterprise custom)**.

FlowStage fixes this for self-hosted teams with a **100% client-side visual workbench**, a **zero-dependency Node CLI**, and a **drop-in GitHub Action**:

- **Zero-Noise Semantic Graph Diff** — Strips `position`, `versionId`, `updatedAt`, `meta`, and `pinData` noise automatically. Folds `moved_only` nodes into quiet muted pills (toggleable with one click) so only true semantic changes (`added`, `modified`, `removed`) and rewired edges stand out.
- **Line-by-Line Prompt, Code & Parameter Diffs** — Unescapes LangChain AI Agent `systemMessage` / prompts and JavaScript / Python `Code` nodes into clean unified line diffs.
- **10-Rule Production & Security Redline Gate** — Catches hardcoded API keys (`sk-`, `ghp_`, `AKIA`, `xoxb-`, Bearer tokens), plaintext passwords, unauthenticated public webhooks, `localhost`/`ngrok`/`staging` URLs, command injection in `Execute Command`, missing `errorWorkflow`, and **AI prompt guardrail regressions**.
- **Staging → Production Promotion Mapper** — Extracts every Credential ID, webhook path, environment host, and literal secret; maps them to production values; re-runs the security gate live; and exports clean `prod.workflow.json` + atomic `curl` deploy & rollback scripts.

---

## FlowStage vs. Official n8n Business / Enterprise

| Capability | FlowStage OSS (MIT) | FlowStage Pro ($39/mo) | n8n Business / Enterprise |
| :--- | :--- | :--- | :--- |
| Pricing | $0 (MIT) | $39/mo | n8n Business (Self-Hosted, €667/mo billed annually / €800/mo monthly; Enterprise custom) |
| Visual semantic node graph diff | Included | Included | Visual diff in Business/Enterprise; Community has no Git source control |
| Position & metadata noise folding | Included | Included | No |
| Line-level AI Prompt & JS/Python Code diff | Included | Included | No |
| 10-rule Secret, Webhook & Guardrail audit | Included | + Custom org rules | No |
| Staging → Prod Credential & URL mapper | Export writable API JSON + `curl` deploy/rollback | 1-click n8n API sync + RBAC | Environments add-on |
| GitHub Action sticky PR comment & CI gate | Included | Included | No |

---

## Staging → Production Promotion Mapper

Map staging Credential IDs, enforce `headerAuth` with bound production credentials on exposed webhooks, replace standalone scalar keys with `={{ $env.* }}`, map non-production hosts to explicit trusted `https://` production URLs, and watch auto-remediable security/config alerts clear while preserving manual AI prompt & shell review gates before exporting.

![FlowStage Staging to Production Promotion Mapper](docs/assets/flowstage-promote-mapper.png)

---

## Quick Start

### 1. Browser Workbench (Zero Login, 100% Local)

Open the hosted workbench at **[https://sunxiuguo.github.io/flowstage/](https://sunxiuguo.github.io/flowstage/)** or run it locally:

```bash
git clone https://github.com/sunxiuguo/flowstage.git
cd flowstage
npm install
npm run dev
```

Your workflow JSON is parsed and audited strictly inside your browser tab—nothing is uploaded to any server.

### 2. CLI

FlowStage ships a standalone zero-dependency Node 20+ ESM binary (`cli/flowstage.mjs`):

```bash
# Generate a Markdown PR diff + security audit report
node cli/flowstage.mjs diff examples/ai-lead-base.json examples/ai-lead-head.json --format markdown

# Fail CI with exit code 1 if any High or Critical redline is triggered
node cli/flowstage.mjs diff base.json head.json --fail-on high

# Output structured JSON for custom pipelines
node cli/flowstage.mjs diff base.json head.json --format json

# Audit a single exported workflow JSON
node cli/flowstage.mjs audit workflow.json --fail-on critical
```

### 3. GitHub Action

Drop `.github/workflows/flowstage.yml` into your n8n GitOps repository to get automatic sticky PR comments and security-gate merge blocking on every Pull Request:

```yaml
name: FlowStage n8n PR Review

on:
  pull_request:
    paths:
      - 'workflows/**/*.json'

permissions:
  contents: read
  pull-requests: write

jobs:
  n8n-semantic-diff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0

      - uses: sunxiuguo/flowstage@v0.1.0
        with:
          workflow-dir: workflows
          fail-on-severity: high
          comment-pr: 'true'
```

---

## 10 Production & Security Redlines

| Rule ID | Severity | What It Catches |
| :--- | :--- | :--- |
| `FS-SEC-001` | **CRITICAL** | Hardcoded API keys & tokens (`sk-`, `sk_live_`, `rk_live_`, `sk_test_`, `ghp_`, `AKIA`, `xoxb-`, `AIza`, literal `Bearer` headers) across all nodes (including disabled nodes and mixed expressions), while exempting pure `$env`/`$vars`/`$credentials` references |
| `FS-SEC-002` | **CRITICAL** | Plaintext passwords, client secrets, and embedded PEM private keys |
| `FS-SEC-003` | **HIGH** | Public `Webhook` / `Form Trigger` / `Chat Trigger` nodes with `authentication: "none"` or auth modes missing a bound credential ID |
| `FS-SEC-004` | **HIGH** | Non-production endpoints (`localhost`, `127.0.0.1`, `ngrok`, `trycloudflare`, `staging.`, `.internal`, `.local`) |
| `FS-REL-005` | **MEDIUM** | Missing `settings.errorWorkflow` global error handler |
| `FS-SEC-006` | **CRITICAL / HIGH** | `Execute Command` / `SSH` shell execution (elevated to Critical on `{{ }}` command-injection interpolation) and `child_process`/`eval` in Code nodes |
| `FS-OPS-007` | **HIGH** | Staging / dev / sandbox Credential IDs or names still bound to workflow nodes |
| `FS-SEC-008` | **MEDIUM** | Disabled TLS validation (`allowUnauthorizedCerts: true`) or plaintext external `http://` calls |
| `FS-AI-009` | **HIGH** | AI prompt guardrail regression (removed `NEVER`/`DO NOT`/`STRICT JSON` safety constraints or >35% prompt truncation in diff) |
| `FS-REL-010` | **LOW** | Pinned test data (`pinData`) left inside workflow exports |

---

## Mobile-Ready Review

Review diffs and security redlines cleanly on mobile viewports (`390×844`) with zero horizontal overflow:

<p align="center">
  <img src="docs/screenshots/mobile-diff.png" alt="FlowStage Mobile Diff" width="320" />
</p>

---

## Development & Tests

```bash
npm test         # Vitest unit suite (normalization, graph diff, line diff, 10 audit rules, promotion, markdown)
npm run build    # Type-check + Vite static build (GitHub Pages compatible) + zero-dep CLI/Action bundles
```

---

## Need a 48h Fixed-Price Setup / Zero-Downtime Migration Sprint? ($299–$450)

FlowStage core (Workbench, CLI, GitHub Action) is **MIT licensed and free forever**. If you want an engineer to set up your self-hosted n8n GitOps pipeline and staged Staging → Production promotion with pre-cutover rollback snapshots, fixed-scope 48h sprints are available:

| Sprint Package | Fixed Price | Deliverables & Acceptance Scope | SLA |
| :--- | :--- | :--- | :--- |
| **Single-Instance GitOps & Gate Sprint** | **$299** | Repo workflow structure + live `flowstage.yml` PR diff/security gate + pre/post 10-rule static audit & config remediation across up to 15 workflows (manual AI prompt/shell items documented for owner sign-off) | **48 hours** from repo & export handoff |
| **Multi-Env / Agency Migration Sprint** | **$450** | Everything in Single-Instance plus Staging → Prod credential ID, `headerAuth` webhook, and `$env` secret remapping + verified `curl` deploy/rollback scripts (validated via n8n API PUT response, node count, active flag, and pre-cutover backup snapshot; excludes custom business-logic E2E testing) | **48 hours** from repo & staging/prod access |

- **One-click booking / scope check:** [**Email sunxg5512@gmail.com to book a 48h FlowStage Sprint →**](mailto:sunxg5512@gmail.com?subject=FlowStage%2048h%20Fixed-Price%20Setup%20Sprint%20(%24299-%24450)&body=Hi%20Lubai%2C%0D%0A%0D%0AWe%20want%20to%20book%20a%2048h%20FlowStage%20setup%20%2F%20migration%20sprint%20(%24299-%24450).%0D%0A%0D%0A-%20Self-hosted%20n8n%20instances%20%2F%20workflows%3A%0D%0A-%20Target%20window%3A%0D%0A-%20Notes%3A)
- Optional ongoing licenses are also available for teams wanting automated live n8n API sync and drift alerts: **Self-Hosted Pro ($39/mo)** and **Agency ($99/mo)**.

*FlowStage is an independent open-source project and is not affiliated with or endorsed by n8n GmbH.*

---

## License

MIT © 2026 FlowStage Contributors
