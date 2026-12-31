import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  Copy,
  Download,
  Mail,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  DEFAULT_N8N_EXAMPLE_URL,
  applyPromotionPlan,
  createDefaultPromotionPlan,
  extractPromotionSurface,
  generateDeployScripts,
  validateDeployFileName,
  validateN8nUrl,
  validateWorkflowId,
} from '../core';
import type { AuditResult, N8nWorkflow, PromotionPlan, SecurityFinding, WorkflowSample } from '../core';

interface PromotePanelProps {
  workflow: N8nWorkflow;
  baseWorkflow?: N8nWorkflow;
  preAudit: AuditResult;
  sampleHints?: WorkflowSample['defaultProdPlanHints'];
  sourceKey: string;
}

function isManualReviewFinding(f: SecurityFinding, manualSecretSurfaceIds: Set<string>): boolean {
  if (f.ruleId === 'FS-AI-009' || f.ruleId === 'FS-SEC-006') return true;
  if (
    (f.ruleId === 'FS-SEC-001' || f.ruleId === 'FS-SEC-002') &&
    f.nodeKey &&
    f.fieldPath &&
    manualSecretSurfaceIds.has(`${f.nodeKey}::${f.fieldPath}`)
  ) {
    return true;
  }
  return false;
}

function buildSafeProdFileName(workflowName: string): string {
  const slug =
    workflowName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'workflow';
  return `${slug}.prod.json`;
}

export function PromotePanel({
  workflow,
  baseWorkflow,
  preAudit,
  sampleHints,
  sourceKey,
}: PromotePanelProps) {
  const surface = useMemo(() => extractPromotionSurface(workflow), [workflow]);

  const [plan, setPlan] = useState<PromotionPlan>(() =>
    createDefaultPromotionPlan(surface, sampleHints),
  );
  const [n8nBaseUrl, setN8nBaseUrl] = useState(DEFAULT_N8N_EXAMPLE_URL);
  const [targetWorkflowId, setTargetWorkflowId] = useState('');
  const [scriptTab, setScriptTab] = useState<'deploy' | 'rollback'>('deploy');
  const [copiedScript, setCopiedScript] = useState(false);

  // Reset promotion plan cleanly whenever workflow source switches
  useEffect(() => {
    setPlan(createDefaultPromotionPlan(surface, sampleHints));
    setTargetWorkflowId('');
  }, [sourceKey, surface, sampleHints]);

  const promotion = useMemo(
    () => applyPromotionPlan(workflow, plan, baseWorkflow),
    [workflow, plan, baseWorkflow],
  );

  const safeFileName = useMemo(
    () => buildSafeProdFileName(plan.workflowName),
    [plan.workflowName],
  );

  const urlValidation = useMemo(() => validateN8nUrl(n8nBaseUrl), [n8nBaseUrl]);
  const idValidation = useMemo(() => validateWorkflowId(targetWorkflowId), [targetWorkflowId]);
  const fileValidation = useMemo(() => validateDeployFileName(safeFileName), [safeFileName]);

  const deployValidationError =
    (!urlValidation.valid && urlValidation.error) ||
    (!idValidation.valid && idValidation.error) ||
    (!fileValidation.valid && fileValidation.error) ||
    null;

  const scripts = useMemo(() => {
    if (deployValidationError) return null;
    try {
      return generateDeployScripts(promotion.prodWorkflow, {
        n8nBaseUrl: urlValidation.normalized,
        targetWorkflowId: idValidation.normalized,
        fileName: fileValidation.normalized,
      });
    } catch {
      return null;
    }
  }, [
    deployValidationError,
    promotion.prodWorkflow,
    urlValidation.normalized,
    idValidation.normalized,
    fileValidation.normalized,
  ]);

  const manualSecretSurfaceIds = useMemo(
    () => new Set(surface.secrets.filter((s) => s.manualRequired).map((s) => s.surfaceId)),
    [surface.secrets],
  );

  const postFindingIds = useMemo(
    () => new Set(promotion.postAudit.findings.map((f) => f.id)),
    [promotion.postAudit.findings],
  );

  const autoClearedFindings = useMemo(
    () => preAudit.findings.filter((f) => !postFindingIds.has(f.id)),
    [preAudit.findings, postFindingIds],
  );

  const manualReviewFindings = useMemo(
    () =>
      promotion.postAudit.findings.filter((f) =>
        isManualReviewFinding(f, manualSecretSurfaceIds),
      ),
    [promotion.postAudit.findings, manualSecretSurfaceIds],
  );

  const remainingConfigFindings = useMemo(
    () =>
      promotion.postAudit.findings.filter(
        (f) => !isManualReviewFinding(f, manualSecretSurfaceIds),
      ),
    [promotion.postAudit.findings, manualSecretSurfaceIds],
  );

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(promotion.prodApiPayload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeFileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyScript = async () => {
    if (!scripts) return;
    const text = scriptTab === 'deploy' ? scripts.deployBash : scripts.rollbackBash;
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
    setCopiedScript(true);
    window.setTimeout(() => setCopiedScript(false), 1800);
  };

  const preAlerts = preAudit.summary.critical + preAudit.summary.high + preAudit.summary.medium;

  return (
    <div className="fs-page-split">
      {/* Left: Staging -> Production Mapping Controls */}
      <div className="fs-pane">
        <div className="fs-page-heading">
          <h1>Staging → Production Promotion Mapper</h1>
          <button
            type="button"
            className="fs-btn fs-btn-sm"
            onClick={() => {
              setPlan(createDefaultPromotionPlan(surface, sampleHints));
              setTargetWorkflowId('');
            }}
          >
            <RotateCcw size={13} />
            Reset Defaults
          </button>
        </div>

        {/* Target Workflow Settings */}
        <section className="fs-panel">
          <div className="fs-panel-head">
            <h2>Production Target Settings</h2>
            <span className="fs-count-chip">Workflow</span>
          </div>
          <div className="fs-panel-body">
            <div className="fs-form-grid">
              <div className="fs-field">
                <label htmlFor="prod-wf-name">Production Workflow Name</label>
                <input
                  id="prod-wf-name"
                  className="fs-input"
                  value={plan.workflowName}
                  onChange={(e) => setPlan((p) => ({ ...p, workflowName: e.target.value }))}
                />
              </div>
              <div className="fs-field">
                <label htmlFor="prod-error-wf">Global Error Workflow ID</label>
                <input
                  id="prod-error-wf"
                  className="fs-input mono"
                  value={plan.errorWorkflow}
                  placeholder="wf-prod-error-handler-01"
                  onChange={(e) => setPlan((p) => ({ ...p, errorWorkflow: e.target.value }))}
                />
              </div>
              <div className="fs-field">
                <label htmlFor="prod-n8n-url">Target n8n Instance URL (https://)</label>
                <input
                  id="prod-n8n-url"
                  className="fs-input mono"
                  value={n8nBaseUrl}
                  placeholder={DEFAULT_N8N_EXAMPLE_URL}
                  onChange={(e) => setN8nBaseUrl(e.target.value)}
                />
                {!urlValidation.valid && (
                  <span style={{ fontSize: 11.5, color: '#fda4af' }}>{urlValidation.error}</span>
                )}
              </div>
              <div className="fs-field">
                <label htmlFor="prod-wf-id">Target Prod Workflow ID (optional)</label>
                <input
                  id="prod-wf-id"
                  className="fs-input mono"
                  value={targetWorkflowId}
                  placeholder="<PROD_WORKFLOW_ID> or set $N8N_WORKFLOW_ID"
                  onChange={(e) => setTargetWorkflowId(e.target.value)}
                />
                {!idValidation.valid ? (
                  <span style={{ fontSize: 11.5, color: '#fda4af' }}>{idValidation.error}</span>
                ) : (
                  <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    Leave blank to require N8N_WORKFLOW_ID at deploy time (never reuses staging ID).
                  </span>
                )}
              </div>
              <div
                className="fs-field"
                style={{ justifyContent: 'flex-end', gap: 10, paddingBottom: 4, gridColumn: '1 / -1' }}
              >
                <label className="fs-checkbox-row">
                  <input
                    type="checkbox"
                    checked={plan.active}
                    onChange={(e) => setPlan((p) => ({ ...p, active: e.target.checked }))}
                  />
                  Activate after PUT via <code className="mono">POST /activate</code>
                </label>
                {surface.hasPinData && (
                  <label className="fs-checkbox-row">
                    <input
                      type="checkbox"
                      checked={plan.stripPinData}
                      onChange={(e) => setPlan((p) => ({ ...p, stripPinData: e.target.checked }))}
                    />
                    Strip pinned test data (<code className="mono">pinData</code>)
                  </label>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Hardcoded Secret Remediation */}
        {surface.secrets.length > 0 && (
          <section className="fs-panel" style={{ borderColor: 'var(--rose-border)' }}>
            <div className="fs-panel-head">
              <h2>Hardcoded Secrets → $env Remediation</h2>
              <span className="fs-tag fs-tag-critical">{surface.secrets.length} detected</span>
            </div>
            <div className="fs-panel-body">
              {surface.secrets.map((sec) => {
                const entry = plan.secrets[sec.surfaceId] ?? {
                  replaceWithEnv: !sec.manualRequired,
                  envVarName: sec.suggestedEnvVar,
                  manualRequired: sec.manualRequired,
                };
                return (
                  <div key={sec.surfaceId} className="fs-map-row">
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{sec.nodeName}</span>
                        {sec.manualRequired && (
                          <span className="fs-tag fs-tag-high">Manual Edit</span>
                        )}
                      </div>
                      <div className="mono" style={{ fontSize: 12, color: '#fda4af' }}>
                        {sec.redactedPreview}
                      </div>
                      <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                        {sec.fieldPath}
                      </div>
                    </div>
                    <ArrowRight size={14} className="fs-map-arrow" color="#676f80" />
                    {sec.manualRequired ? (
                      <div
                        style={{
                          fontSize: 12,
                          color: '#fcd34d',
                          background: 'rgba(245, 158, 11, 0.08)',
                          border: '1px solid rgba(245, 158, 11, 0.25)',
                          borderRadius: 6,
                          padding: '6px 8px',
                        }}
                      >
                        <strong style={{ display: 'block', marginBottom: 2 }}>
                          Manual code/text edit required
                        </strong>
                        {sec.manualReason ??
                          'Secret is embedded inside code or composite text; update the node manually to reference $env.'}
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <label className="fs-checkbox-row">
                          <input
                            type="checkbox"
                            checked={entry.replaceWithEnv}
                            onChange={(e) =>
                              setPlan((p) => ({
                                ...p,
                                secrets: {
                                  ...p.secrets,
                                  [sec.surfaceId]: { ...entry, replaceWithEnv: e.target.checked },
                                },
                              }))
                            }
                          />
                          Replace scalar literal with <code className="mono">$env</code>
                        </label>
                        <input
                          className="fs-input mono"
                          aria-label={`Environment variable for ${sec.nodeName}`}
                          value={entry.envVarName}
                          disabled={!entry.replaceWithEnv}
                          onChange={(e) =>
                            setPlan((p) => ({
                              ...p,
                              secrets: {
                                ...p.secrets,
                                [sec.surfaceId]: { ...entry, envVarName: e.target.value },
                              },
                            }))
                          }
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Credential Mapping Table */}
        <section className="fs-panel">
          <div className="fs-panel-head">
            <h2>Credential ID & Name Mapping</h2>
            <span className="fs-count-chip tabular">{surface.credentials.length}</span>
          </div>
          <div className="fs-panel-body">
            {surface.credentials.length === 0 ? (
              <div style={{ color: 'var(--ink-secondary)', fontSize: 13 }}>
                No n8n credentials referenced in this workflow.
              </div>
            ) : (
              surface.credentials.map((cred) => {
                const mapping = plan.credentials[cred.surfaceId] ?? {
                  targetId: cred.currentId,
                  targetName: cred.currentName,
                };
                return (
                  <div key={cred.surfaceId} className="fs-map-row">
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{cred.currentName}</span>
                        {cred.looksNonProd && (
                          <span className="fs-tag fs-tag-high">Staging Cred</span>
                        )}
                      </div>
                      <div className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                        {cred.credType} · {cred.currentId || 'no-id'}
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-secondary)', marginTop: 2 }}>
                        Used by: {cred.usedByNodes.join(', ')}
                      </div>
                    </div>
                    <ArrowRight size={14} className="fs-map-arrow" color="#676f80" />
                    <div className="fs-form-grid">
                      <input
                        className="fs-input mono"
                        aria-label={`Prod ID for ${cred.currentName}`}
                        placeholder="Prod Credential ID"
                        value={mapping.targetId}
                        onChange={(e) =>
                          setPlan((p) => ({
                            ...p,
                            credentials: {
                              ...p.credentials,
                              [cred.surfaceId]: { ...mapping, targetId: e.target.value },
                            },
                          }))
                        }
                      />
                      <input
                        className="fs-input"
                        aria-label={`Prod Name for ${cred.currentName}`}
                        placeholder="Prod Credential Name"
                        value={mapping.targetName}
                        onChange={(e) =>
                          setPlan((p) => ({
                            ...p,
                            credentials: {
                              ...p.credentials,
                              [cred.surfaceId]: { ...mapping, targetName: e.target.value },
                            },
                          }))
                        }
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Webhook Hardening */}
        {surface.webhooks.length > 0 && (
          <section className="fs-panel">
            <div className="fs-panel-head">
              <h2>Webhook Paths & Auth Hardening</h2>
              <span className="fs-count-chip tabular">{surface.webhooks.length}</span>
            </div>
            <div className="fs-panel-body">
              {surface.webhooks.map((wh) => {
                const wp = plan.webhooks[wh.nodeKey] ?? {
                  targetPath: wh.path,
                  enforceAuth: wh.isUnauthenticated || wh.missingAuthCredential,
                  authCredentialId: wh.authCredentialId ?? '',
                  authCredentialName: wh.authCredentialName ?? '',
                };
                const needsAuthHardening = wh.isUnauthenticated || wh.missingAuthCredential;
                return (
                  <div key={wh.nodeKey} className="fs-map-row">
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{wh.nodeName}</span>
                        {wh.isUnauthenticated && (
                          <span className="fs-tag fs-tag-high">Auth: none</span>
                        )}
                        {!wh.isUnauthenticated && wh.missingAuthCredential && (
                          <span className="fs-tag fs-tag-high">Missing Cred</span>
                        )}
                      </div>
                      <div className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                        {wh.httpMethod} /{wh.path}
                      </div>
                    </div>
                    <ArrowRight size={14} className="fs-map-arrow" color="#676f80" />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <input
                        className="fs-input mono"
                        aria-label={`Prod webhook path for ${wh.nodeName}`}
                        value={wp.targetPath}
                        onChange={(e) =>
                          setPlan((p) => ({
                            ...p,
                            webhooks: {
                              ...p.webhooks,
                              [wh.nodeKey]: { ...wp, targetPath: e.target.value },
                            },
                          }))
                        }
                      />
                      {needsAuthHardening && (
                        <>
                          <label className="fs-checkbox-row">
                            <input
                              type="checkbox"
                              checked={wp.enforceAuth}
                              onChange={(e) =>
                                setPlan((p) => ({
                                  ...p,
                                  webhooks: {
                                    ...p.webhooks,
                                    [wh.nodeKey]: { ...wp, enforceAuth: e.target.checked },
                                  },
                                }))
                              }
                            />
                            Enforce <code className="mono">headerAuth</code> + bind Prod credential
                          </label>
                          {wp.enforceAuth && (
                            <div className="fs-form-grid">
                              <input
                                className="fs-input mono"
                                aria-label={`Prod auth credential ID for ${wh.nodeName}`}
                                placeholder="Prod httpHeaderAuth Cred ID (required)"
                                value={wp.authCredentialId ?? ''}
                                onChange={(e) =>
                                  setPlan((p) => ({
                                    ...p,
                                    webhooks: {
                                      ...p.webhooks,
                                      [wh.nodeKey]: { ...wp, authCredentialId: e.target.value },
                                    },
                                  }))
                                }
                              />
                              <input
                                className="fs-input"
                                aria-label={`Prod auth credential name for ${wh.nodeName}`}
                                placeholder="Prod Webhook Auth Name"
                                value={wp.authCredentialName ?? ''}
                                onChange={(e) =>
                                  setPlan((p) => ({
                                    ...p,
                                    webhooks: {
                                      ...p.webhooks,
                                      [wh.nodeKey]: { ...wp, authCredentialName: e.target.value },
                                    },
                                  }))
                                }
                              />
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Endpoint URL Mapper */}
        {surface.endpoints.length > 0 && (
          <section className="fs-panel">
            <div className="fs-panel-head">
              <h2>Environment Endpoints</h2>
              <span className="fs-count-chip tabular">{surface.endpoints.length}</span>
            </div>
            <div className="fs-panel-body">
              {surface.endpoints.map((ep) => {
                const entry = plan.endpoints[ep.surfaceId] ?? {
                  targetUrl: ep.isNonProd ? '' : ep.url,
                };
                return (
                  <div key={ep.surfaceId} className="fs-map-row">
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{ep.nodeName}</span>
                        {ep.isNonProd && <span className="fs-tag fs-tag-high">Non-Prod Host</span>}
                      </div>
                      <div
                        className="mono"
                        style={{ fontSize: 12, color: 'var(--ink-muted)', wordBreak: 'break-all' }}
                      >
                        {ep.url}
                      </div>
                    </div>
                    <ArrowRight size={14} className="fs-map-arrow" color="#676f80" />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <input
                        className="fs-input mono"
                        aria-label={`Prod endpoint for ${ep.nodeName}`}
                        placeholder={
                          ep.isNonProd
                            ? 'Enter trusted https:// production URL'
                            : 'https://api.example.invalid/...'
                        }
                        value={entry.targetUrl}
                        onChange={(e) =>
                          setPlan((p) => ({
                            ...p,
                            endpoints: {
                              ...p.endpoints,
                              [ep.surfaceId]: { targetUrl: e.target.value },
                            },
                          }))
                        }
                      />
                      {ep.isNonProd && !entry.targetUrl.trim() && (
                        <span style={{ fontSize: 11.5, color: '#fcd34d' }}>
                          Not auto-guessed — enter an explicit trusted https:// production URL to clear FS-SEC-004.
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {/* Right: Live Dry-Run Gate & Deploy Pack */}
      <div className="fs-pane fs-pane-right">
        <div className="fs-page-heading">
          <h1>Dry-Run Verification & Deploy Pack</h1>
          <button
            type="button"
            className="fs-btn fs-btn-primary"
            onClick={handleDownloadJson}
          >
            <Download size={14} />
            Export Prod API JSON
          </button>
        </div>

        {/* Pre vs Post Security Gate */}
        <section className="fs-panel">
          <div className="fs-panel-head">
            <h2>Post-Promotion Security Gate</h2>
            <span
              className={`fs-tag ${
                promotion.postAudit.summary.verdict === 'passed'
                  ? 'fs-tag-added'
                  : promotion.postAudit.summary.verdict === 'warning'
                    ? 'fs-tag-modified'
                    : 'fs-tag-critical'
              }`}
            >
              {promotion.postAudit.summary.verdict.toUpperCase()}
            </span>
          </div>
          <div className="fs-panel-body">
            <div
              className="tabular"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 10,
              }}
            >
              <div className="fs-node-header-card">
                <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>Before</span>
                <strong style={{ fontSize: 20, color: preAlerts > 0 ? '#fda4af' : '#6ee7b7' }}>
                  {preAlerts} {preAlerts === 1 ? 'alert' : 'alerts'}
                </strong>
              </div>
              <div className="fs-node-header-card">
                <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>Auto-Cleared</span>
                <strong
                  style={{
                    fontSize: 20,
                    color: autoClearedFindings.length > 0 ? '#6ee7b7' : 'var(--ink-primary)',
                  }}
                >
                  {autoClearedFindings.length} fixed
                </strong>
              </div>
              <div className="fs-node-header-card">
                <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>Manual / Unmapped</span>
                <strong
                  style={{
                    fontSize: 20,
                    color: promotion.postAudit.findings.length === 0 ? '#6ee7b7' : '#fcd34d',
                  }}
                >
                  {promotion.postAudit.findings.length} left
                </strong>
              </div>
            </div>

            {autoClearedFindings.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: '#6ee7b7',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <ShieldCheck size={14} />
                  Auto-Remediated Security & Config Items ({autoClearedFindings.length})
                </div>
                {autoClearedFindings.map((f) => (
                  <div
                    key={`cleared-${f.id}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: 12,
                      padding: '5px 8px',
                      borderRadius: 6,
                      background: 'rgba(16, 185, 129, 0.08)',
                      border: '1px solid rgba(16, 185, 129, 0.22)',
                      color: '#a7f3d0',
                    }}
                  >
                    <span>
                      {f.nodeName ? `${f.nodeName}: ` : ''}
                      {f.title}
                    </span>
                    <span className="mono">{f.ruleId}</span>
                  </div>
                ))}
              </div>
            )}

            {manualReviewFindings.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: '#fcd34d',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <AlertTriangle size={14} />
                  Manual Logic / Prompt / Code Review Required ({manualReviewFindings.length})
                </div>
                {manualReviewFindings.map((f) => (
                  <div
                    key={f.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: 12.5,
                      padding: '6px 8px',
                      borderRadius: 6,
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--amber-border)',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <ShieldAlert size={13} color={f.severity === 'critical' ? '#f43f5e' : '#f59e0b'} />
                      {f.nodeName ? `${f.nodeName}: ` : ''}
                      {f.title}
                    </span>
                    <span className="mono" style={{ color: 'var(--ink-muted)' }}>
                      {f.ruleId}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {remainingConfigFindings.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    color: '#fda4af',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <ShieldAlert size={14} />
                  Pending Explicit Production Mapping ({remainingConfigFindings.length})
                </div>
                {remainingConfigFindings.map((f) => (
                  <div
                    key={f.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: 12.5,
                      padding: '6px 8px',
                      borderRadius: 6,
                      background: 'var(--bg-elevated)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <ShieldAlert size={13} color={f.severity === 'critical' ? '#f43f5e' : '#f59e0b'} />
                      {f.nodeName ? `${f.nodeName}: ` : ''}
                      {f.title}
                    </span>
                    <span className="mono" style={{ color: 'var(--ink-muted)' }}>
                      {f.ruleId}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {promotion.postAudit.findings.length === 0 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  color: '#6ee7b7',
                  fontSize: 13,
                }}
              >
                <ShieldCheck size={15} />
                Zero security redlines or prompt regressions remaining in promoted production artifact.
              </div>
            )}
          </div>
        </section>

        {/* Dry-Run Changes Summary */}
        <section className="fs-panel">
          <div className="fs-panel-head">
            <h2>Dry-Run Delta</h2>
            <span className="fs-count-chip tabular">
              {promotion.diffFromStaging.summary.modifiedNodes} nodes ·{' '}
              {promotion.diffFromStaging.summary.settingChanges} settings
            </span>
          </div>
          <div className="fs-panel-body">
            {promotion.changesApplied === 0 ? (
              <div style={{ color: 'var(--ink-secondary)', fontSize: 13 }}>
                No mapping overrides configured yet.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {promotion.diffFromStaging.nodes
                  .filter((n) => n.status === 'modified')
                  .map((n) => (
                    <div
                      key={n.key}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: 13,
                        paddingBottom: 6,
                        borderBottom: '1px solid var(--border-subtle)',
                      }}
                    >
                      <span style={{ fontWeight: 500 }}>{n.name}</span>
                      <span style={{ color: '#fcd34d' }}>{n.summary}</span>
                    </div>
                  ))}
                {promotion.diffFromStaging.settingDiffs.map((s) => (
                  <div
                    key={s.field}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 12.5,
                      fontFamily: 'var(--font-mono)',
                    }}
                  >
                    <span style={{ color: 'var(--ink-secondary)' }}>{s.field}</span>
                    <span style={{ color: '#6ee7b7' }}>{JSON.stringify(s.after)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Deploy & Rollback Scripts */}
        <section className="fs-panel">
          <div className="fs-panel-head">
            <div className="fs-segmented">
              <button
                type="button"
                className="fs-seg-btn"
                data-active={scriptTab === 'deploy' ? 'true' : 'false'}
                onClick={() => setScriptTab('deploy')}
              >
                n8n API Deploy (curl)
              </button>
              <button
                type="button"
                className="fs-seg-btn"
                data-active={scriptTab === 'rollback' ? 'true' : 'false'}
                onClick={() => setScriptTab('rollback')}
              >
                Rollback Script
              </button>
            </div>
            <button
              type="button"
              className="fs-btn fs-btn-sm"
              disabled={!scripts}
              onClick={handleCopyScript}
            >
              {copiedScript ? <Check size={13} color="#10B981" /> : <Copy size={13} />}
              {copiedScript ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="fs-panel-body">
            {deployValidationError ? (
              <div
                style={{
                  fontSize: 12.5,
                  color: '#fda4af',
                  padding: '8px 10px',
                  borderRadius: 6,
                  background: 'var(--rose-bg)',
                  border: '1px solid var(--rose-border)',
                }}
              >
                Cannot generate deploy script: {deployValidationError}
              </div>
            ) : (
              <pre className="fs-code-box">
                {scripts ? (scriptTab === 'deploy' ? scripts.deployBash : scripts.rollbackBash) : ''}
              </pre>
            )}
          </div>
        </section>

        {/* 48h Fixed-Price Setup / Migration Sprint */}
        <section className="fs-panel">
          <div className="fs-panel-head">
            <h2 style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Clock size={14} color="#10B981" /> Need a 48h Fixed-Price Setup / Zero-Downtime Migration Sprint? ($299–$450)
            </h2>
            <span className="fs-tag fs-tag-added">48h SLA</span>
          </div>
          <div className="fs-panel-body">
            <div style={{ fontSize: 13, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
              Want an engineer to remap Staging → Prod credentials, enforce webhook auth, eliminate hardcoded secrets, and wire <code>flowstage.yml</code> CI gates on your n8n repo?
            </div>
            <ul className="fs-sprint-deliverables">
              <li>
                <Check size={13} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                <span><strong>$299 Single-Instance:</strong> GitOps PR gate + 10-rule audit across up to 15 workflows</span>
              </li>
              <li>
                <Check size={13} color="#10B981" style={{ flexShrink: 0, marginTop: 2 }} />
                <span><strong>$450 Multi-Env / Agency:</strong> Full Staging → Prod credential &amp; webhook remapping + verified deploy/rollback scripts</span>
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
