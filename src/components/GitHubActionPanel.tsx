import { useMemo, useState } from 'react';
import { Check, Clock, Copy, Download, Mail, Terminal } from 'lucide-react';
import { formatMarkdownReport } from '../core';
import type { AuditResult, WorkflowDiffResult } from '../core';

interface GitHubActionPanelProps {
  diff: WorkflowDiffResult;
  audit: AuditResult;
}

const GITHUB_WORKFLOW_YAML = `name: FlowStage n8n PR Review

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
          comment-pr: 'true'`;

const CLI_SNIPPET = `# Zero-dependency Node 20+ CLI
npx flowstage diff workflows/prod.json workflows/staging.json \\
  --format markdown \\
  --fail-on high

# Output structured JSON for custom pipelines
npx flowstage diff base.json head.json --format json`;

export function GitHubActionPanel({ diff, audit }: GitHubActionPanelProps) {
  const markdown = useMemo(
    () =>
      formatMarkdownReport(diff, audit, {
        filePath: `workflows/${diff.workflowName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`,
      }),
    [diff, audit],
  );

  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  const downloadMarkdown = () => {
    const blob = new Blob([markdown], { type: 'text/markdown' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'flowstage-pr-report.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fs-page-split">
      {/* Left: Live Generated PR Comment Preview */}
      <div className="fs-pane">
        <div className="fs-page-heading">
          <h1>Live GitHub PR Comment Output</h1>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="fs-btn fs-btn-sm"
              onClick={downloadMarkdown}
            >
              <Download size={13} />
              .md
            </button>
            <button
              type="button"
              className="fs-btn fs-btn-sm fs-btn-primary"
              onClick={() => copyText('pr-md', markdown)}
            >
              {copiedId === 'pr-md' ? <Check size={13} /> : <Copy size={13} />}
              {copiedId === 'pr-md' ? 'Copied' : 'Copy PR Comment'}
            </button>
          </div>
        </div>

        <section className="fs-panel">
          <div className="fs-panel-head">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <strong>flowstage-bot</strong>
              <span className="fs-count-chip">bot</span>
              <span style={{ color: 'var(--ink-muted)' }}>commented on PR</span>
            </span>
            <span
              className={`fs-tag ${
                audit.summary.verdict === 'blocked'
                  ? 'fs-tag-critical'
                  : audit.summary.verdict === 'warning'
                    ? 'fs-tag-modified'
                    : 'fs-tag-added'
              }`}
            >
              Gate: {audit.summary.verdict.toUpperCase()}
            </span>
          </div>
          <div className="fs-panel-body">
            <pre className="fs-code-box" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {markdown}
            </pre>
          </div>
        </section>
      </div>

      {/* Right: Action YAML, CLI, and Cost Comparison */}
      <div className="fs-pane fs-pane-right">
        <div className="fs-page-heading">
          <h1>Drop-In GitHub Action & CLI</h1>
        </div>

        <section className="fs-panel">
          <div className="fs-panel-head">
            <h2 className="mono">.github/workflows/flowstage.yml</h2>
            <button
              type="button"
              className="fs-btn fs-btn-sm"
              onClick={() => copyText('yaml', GITHUB_WORKFLOW_YAML)}
            >
              {copiedId === 'yaml' ? <Check size={13} color="#10B981" /> : <Copy size={13} />}
              {copiedId === 'yaml' ? 'Copied' : 'Copy YAML'}
            </button>
          </div>
          <div className="fs-panel-body">
            <pre className="fs-code-box">{GITHUB_WORKFLOW_YAML}</pre>
          </div>
        </section>

        <section className="fs-panel">
          <div className="fs-panel-head">
            <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Terminal size={14} /> Local CLI
            </h2>
            <button
              type="button"
              className="fs-btn fs-btn-sm"
              onClick={() => copyText('cli', CLI_SNIPPET)}
            >
              {copiedId === 'cli' ? <Check size={13} color="#10B981" /> : <Copy size={13} />}
              {copiedId === 'cli' ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="fs-panel-body">
            <pre className="fs-code-box">{CLI_SNIPPET}</pre>
          </div>
        </section>

        <section className="fs-panel">
          <div className="fs-panel-head">
            <h2>Self-Hosted GitOps Economics</h2>
          </div>
          <table className="fs-table tabular">
            <thead>
              <tr>
                <th>Capability</th>
                <th>FlowStage OSS</th>
                <th>FlowStage Pro</th>
                <th>n8n Business / Enterprise</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Price</td>
                <td style={{ color: '#6ee7b7', fontWeight: 600 }}>$0 (MIT)</td>
                <td style={{ fontWeight: 600 }}>$39/mo</td>
                <td style={{ color: 'var(--ink-secondary)' }}>
                  n8n Business (Self-Hosted, €667/mo billed annually / €800/mo monthly; Enterprise custom)
                </td>
              </tr>
              <tr>
                <td>Visual Semantic Node Diff</td>
                <td>Included</td>
                <td>Included</td>
                <td>Visual diff in Business/Enterprise; Community has no Git source control</td>
              </tr>
              <tr>
                <td>10-Rule Secret & Prompt Gate</td>
                <td>Included</td>
                <td>Custom Org Rules</td>
                <td>Not included</td>
              </tr>
              <tr>
                <td>Staging → Prod Mapper</td>
                <td>Export + API curl</td>
                <td>1-Click Git Sync + RBAC</td>
                <td>Environments add-on</td>
              </tr>
            </tbody>
          </table>
        </section>

        <section className="fs-panel">
          <div className="fs-panel-head">
            <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Clock size={14} color="#10B981" /> Need a 48h Fixed-Price Setup / Zero-Downtime Migration Sprint? ($299–$450)
            </h2>
            <span className="fs-tag fs-tag-added">48h SLA</span>
          </div>
          <div className="fs-panel-body">
            <div style={{ fontSize: 13, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
              Prefer a hands-on engineer to wire <code>flowstage.yml</code> CI gates, remediate hardcoded secrets to <code>$env</code>, and verify Staging → Prod credential &amp; rollback scripts on your self-hosted n8n repo?
            </div>
            <ul className="fs-sprint-deliverables">
              <li>
                <Check size={13} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                <span><strong>$299 Single-Instance:</strong> GitOps PR gate + 10-rule audit across up to 15 workflows</span>
              </li>
              <li>
                <Check size={13} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                <span><strong>$450 Multi-Env / Agency:</strong> Full Staging → Prod credential &amp; webhook remapping + tested rollback runbook</span>
              </li>
            </ul>
            <div>
              <a
                href="mailto:sunxg5512@gmail.com?subject=FlowStage%2048h%20Fixed-Price%20Setup%20Sprint%20(%24299-%24450)&body=Hi%20Lubai%2C%0D%0A%0D%0AWe%20want%20to%20book%20a%2048h%20FlowStage%20setup%20%2F%20migration%20sprint%20(%24299-%24450).%0D%0A%0D%0A-%20Self-hosted%20n8n%20instances%20%2F%20workflows%3A%0D%0A-%20Target%20window%3A%0D%0A-%20Notes%3A"
                className="fs-btn fs-btn-primary"
                style={{ textDecoration: 'none' }}
              >
                <Mail size={13} /> Book 48h Sprint (sunxg5512@gmail.com)
              </a>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
