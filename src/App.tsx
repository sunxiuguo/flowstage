import { useMemo, useState } from 'react';
import {
  FileUp,
  GitBranch,
  GitPullRequest,
  Rocket,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { auditWorkflow, diffWorkflows } from './core';
import type { N8nWorkflow } from './core';
import { WORKFLOW_SAMPLES } from './samples';
import { GraphDiffCanvas } from './components/GraphDiffCanvas';
import { InspectorDrawer } from './components/InspectorDrawer';
import { PromotePanel } from './components/PromotePanel';
import { GitHubActionPanel } from './components/GitHubActionPanel';
import { ImportModal } from './components/ImportModal';
import { PricingModal } from './components/PricingModal';

type WorkbenchMode = 'graph' | 'promote' | 'action';

function pickInitialNodeKey(diff: ReturnType<typeof diffWorkflows>): string | null {
  const promptModified = diff.nodes.find(
    (n) => n.status === 'modified' && n.categories.includes('prompt'),
  );
  if (promptModified) return promptModified.key;
  const codeModified = diff.nodes.find(
    (n) => n.status === 'modified' && n.categories.includes('code'),
  );
  if (codeModified) return codeModified.key;
  const anyChanged = diff.nodes.find(
    (n) => n.status === 'modified' || n.status === 'added' || n.status === 'removed',
  );
  return anyChanged?.key ?? diff.nodes[0]?.key ?? null;
}

export function App() {
  const [sampleId, setSampleId] = useState<string>(WORKFLOW_SAMPLES[0].id);
  const [customPair, setCustomPair] = useState<{
    base: N8nWorkflow;
    head: N8nWorkflow;
  } | null>(null);

  const [mode, setMode] = useState<WorkbenchMode>('graph');
  const [hidePositionNoise, setHidePositionNoise] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<'node' | 'audit'>('node');
  const [mobilePane, setMobilePane] = useState<'canvas' | 'inspector'>('canvas');
  const [importOpen, setImportOpen] = useState(false);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [focusTrigger, setFocusTrigger] = useState<{ nodeKey: string; seq: number } | null>(null);

  const activeSample = useMemo(
    () => WORKFLOW_SAMPLES.find((s) => s.id === sampleId),
    [sampleId],
  );

  const baseWorkflow = customPair ? customPair.base : (activeSample ?? WORKFLOW_SAMPLES[0]).base;
  const headWorkflow = customPair ? customPair.head : (activeSample ?? WORKFLOW_SAMPLES[0]).head;

  const diff = useMemo(
    () => diffWorkflows(baseWorkflow, headWorkflow),
    [baseWorkflow, headWorkflow],
  );

  const audit = useMemo(
    () => auditWorkflow(headWorkflow, diff, baseWorkflow),
    [headWorkflow, diff, baseWorkflow],
  );

  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(() =>
    pickInitialNodeKey(diff),
  );

  const handleSampleChange = (nextId: string) => {
    setCustomPair(null);
    setSampleId(nextId);
    const nextSample = WORKFLOW_SAMPLES.find((s) => s.id === nextId) ?? WORKFLOW_SAMPLES[0];
    const nextDiff = diffWorkflows(nextSample.base, nextSample.head);
    setSelectedNodeKey(pickInitialNodeKey(nextDiff));
    setInspectorTab('node');
  };

  const handleCustomApply = (base: N8nWorkflow, head: N8nWorkflow) => {
    setCustomPair({ base, head });
    setSampleId('custom');
    const nextDiff = diffWorkflows(base, head);
    setSelectedNodeKey(pickInitialNodeKey(nextDiff));
    setInspectorTab('node');
    setMode('graph');
  };

  const handleSelectAndFocusNode = (nodeKey: string) => {
    setSelectedNodeKey(nodeKey);
    setFocusTrigger((prev) => ({ nodeKey, seq: (prev?.seq ?? 0) + 1 }));
  };

  const handleCanvasNodeClick = (nodeKey: string) => {
    setSelectedNodeKey(nodeKey);
    setInspectorTab('node');
  };

  const securityBadgeLabel = useMemo(() => {
    const parts: string[] = [];
    if (audit.summary.critical > 0) parts.push(`${audit.summary.critical} Critical`);
    if (audit.summary.high > 0) parts.push(`${audit.summary.high} High`);
    if (parts.length === 0 && audit.summary.medium > 0) {
      parts.push(`${audit.summary.medium} Medium`);
    }
    if (parts.length === 0) return 'Security Passed';
    return parts.join(' · ');
  }, [audit.summary]);

  const effectiveSelectedKey =
    selectedNodeKey && diff.nodes.some((n) => n.key === selectedNodeKey)
      ? selectedNodeKey
      : pickInitialNodeKey(diff);

  const selectedNodeName =
    diff.nodes.find((n) => n.key === effectiveSelectedKey)?.name ?? 'Inspector';

  return (
    <div className="fs-app">
      <header className="fs-header">
        <div className="fs-header-left">
          <div className="fs-brand">
            <span className="fs-brand-mark" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                <rect x="1.5" y="2" width="4.5" height="4.5" rx="1.2" stroke="#10B981" strokeWidth="1.5" />
                <rect x="10" y="2" width="4.5" height="4.5" rx="1.2" stroke="#F59E0B" strokeWidth="1.5" />
                <rect x="10" y="9.5" width="4.5" height="4.5" rx="1.2" stroke="#F3F4F6" strokeWidth="1.5" />
                <path d="M6 4.25H10M3.75 6.5V11.75H10" stroke="#9BA1AE" strokeWidth="1.3" strokeLinecap="round" />
              </svg>
            </span>
            <span>FlowStage</span>
          </div>

          <span className="fs-divider-v fs-hide-xs" />

          <select
            aria-label="Select workflow sample"
            className="fs-select"
            value={sampleId}
            onChange={(e) => {
              if (e.target.value !== 'custom') handleSampleChange(e.target.value);
            }}
          >
            {WORKFLOW_SAMPLES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
            {customPair && <option value="custom">Custom: {diff.workflowName}</option>}
          </select>

          <button
            type="button"
            className="fs-btn"
            aria-label="Import JSON"
            onClick={() => setImportOpen(true)}
          >
            <FileUp size={13} />
            <span className="fs-hide-xs">Import JSON</span>
            <span className="fs-show-xs">JSON</span>
          </button>
        </div>

        <nav className="fs-segmented" aria-label="Workspace mode">
          <button
            type="button"
            className="fs-seg-btn"
            data-active={mode === 'graph' ? 'true' : 'false'}
            onClick={() => setMode('graph')}
          >
            <GitBranch size={13} />
            Graph Diff
          </button>
          <button
            type="button"
            className="fs-seg-btn"
            data-active={mode === 'promote' ? 'true' : 'false'}
            onClick={() => setMode('promote')}
          >
            <Rocket size={13} />
            Promote to Prod
          </button>
          <button
            type="button"
            className="fs-seg-btn"
            data-active={mode === 'action' ? 'true' : 'false'}
            onClick={() => setMode('action')}
          >
            <GitPullRequest size={13} />
            GitHub Action
          </button>
        </nav>

        <div className="fs-header-right">
          {mode === 'graph' && (
            <button
              type="button"
              className="fs-toggle-btn"
              data-active={hidePositionNoise ? 'true' : 'false'}
              aria-pressed={hidePositionNoise}
              onClick={() => setHidePositionNoise((v) => !v)}
            >
              <span className="fs-toggle-dot" />
              <span className="fs-hide-xs">Hide Position Noise</span>
              <span className="fs-show-xs">Noise</span>
              <span className="fs-count-chip">{diff.summary.movedOnlyNodes}</span>
            </button>
          )}

          <button
            type="button"
            className="fs-alert-pill"
            data-verdict={audit.summary.verdict}
            onClick={() => {
              setMode('graph');
              setInspectorTab('audit');
              setMobilePane('inspector');
            }}
          >
            {audit.summary.verdict === 'passed' ? (
              <ShieldCheck size={14} />
            ) : (
              <ShieldAlert size={14} />
            )}
            <span>{securityBadgeLabel}</span>
          </button>

          <button
            type="button"
            className="fs-btn"
            onClick={() => setPricingOpen(true)}
          >
            <Sparkles size={13} />
            <span className="fs-hide-lg">Sprint · </span>
            <span className="tabular">Pro $39</span>
          </button>
        </div>
      </header>

      <main className="fs-main">
        {mode === 'graph' && (
          <>
            <div className="fs-mobile-subbar">
              <div className="fs-segmented" style={{ width: '100%', gridAutoColumns: '1fr' }}>
                <button
                  type="button"
                  className="fs-seg-btn"
                  data-active={mobilePane === 'canvas' ? 'true' : 'false'}
                  onClick={() => setMobilePane('canvas')}
                >
                  Node Graph ({diff.summary.totalNodes})
                </button>
                <button
                  type="button"
                  className="fs-seg-btn"
                  data-active={mobilePane === 'inspector' ? 'true' : 'false'}
                  onClick={() => setMobilePane('inspector')}
                >
                  Diff: {selectedNodeName.slice(0, 18)}
                </button>
              </div>
            </div>

            <div className="fs-workbench">
              <div
                className={mobilePane === 'canvas' ? '' : 'fs-pane-hidden-mobile'}
                style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0 }}
              >
                <GraphDiffCanvas
                  diff={diff}
                  audit={audit}
                  selectedNodeKey={effectiveSelectedKey}
                  focusTrigger={focusTrigger}
                  hidePositionNoise={hidePositionNoise}
                  sampleId={sampleId}
                  onSelectNode={handleCanvasNodeClick}
                />
              </div>

              <div
                className={mobilePane === 'inspector' ? '' : 'fs-pane-hidden-mobile'}
                style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0 }}
              >
                <InspectorDrawer
                  diff={diff}
                  audit={audit}
                  selectedNodeKey={effectiveSelectedKey}
                  activeTab={inspectorTab}
                  onTabChange={setInspectorTab}
                  onSelectAndFocusNode={(key) => {
                    handleSelectAndFocusNode(key);
                    setMobilePane('inspector');
                  }}
                />
              </div>
            </div>
          </>
        )}

        {mode === 'promote' && (
          <PromotePanel
            workflow={headWorkflow}
            baseWorkflow={baseWorkflow}
            preAudit={audit}
            sampleHints={customPair ? undefined : activeSample?.defaultProdPlanHints}
            sourceKey={sampleId}
          />
        )}

        {mode === 'action' && <GitHubActionPanel diff={diff} audit={audit} />}
      </main>

      <footer className="fs-statusbar">
        <div className="fs-statusbar-left">
          <span>FlowStage (MIT) · 100% browser-local diff &amp; audit</span>
          <span className="fs-hide-xs">· Independent OSS, not affiliated with n8n GmbH</span>
        </div>
        <div className="fs-statusbar-right">
          <span className="fs-hide-xs" style={{ color: 'var(--ink-secondary)' }}>
            Need a 48h Fixed-Price Setup / Zero-Downtime Migration Sprint? ($299–$450)
          </span>
          <a
            href="mailto:sunxg5512@gmail.com?subject=FlowStage%2048h%20Fixed-Price%20Setup%20Sprint%20(%24299-%24450)&body=Hi%20Lubai%2C%0D%0A%0D%0AWe%20want%20to%20book%20a%2048h%20FlowStage%20setup%20%2F%20migration%20sprint%20(%24299-%24450).%0D%0A%0D%0A-%20Self-hosted%20n8n%20instances%20%2F%20workflows%3A%0D%0A-%20Target%20window%3A%0D%0A-%20Notes%3A"
            className="fs-status-cta"
          >
            Book 48h Sprint ($299–$450)
          </a>
          <button
            type="button"
            className="fs-status-link"
            onClick={() => setPricingOpen(true)}
          >
            Deliverables &amp; SLA
          </button>
        </div>
      </footer>

      <ImportModal
        open={importOpen}
        initialBase={baseWorkflow}
        initialHead={headWorkflow}
        onClose={() => setImportOpen(false)}
        onApply={handleCustomApply}
      />

      <PricingModal open={pricingOpen} onClose={() => setPricingOpen(false)} />
    </div>
  );
}

export default App;
