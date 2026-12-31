import { useState } from 'react';
import {
  Check,
  ChevronRight,
  Copy,
  FileCode2,
  KeyRound,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { formatMarkdownReport, shortNodeType } from '../core';
import type { AuditResult, NodeDiff, WorkflowDiffResult } from '../core';

interface InspectorDrawerProps {
  diff: WorkflowDiffResult;
  audit: AuditResult;
  selectedNodeKey: string | null;
  activeTab: 'node' | 'audit';
  onTabChange: (tab: 'node' | 'audit') => void;
  onSelectAndFocusNode: (nodeKey: string) => void;
}

export function InspectorDrawer({
  diff,
  audit,
  selectedNodeKey,
  activeTab,
  onTabChange,
  onSelectAndFocusNode,
}: InspectorDrawerProps) {
  const [copiedMd, setCopiedMd] = useState(false);

  const selectedNode: NodeDiff | undefined =
    diff.nodes.find((n) => n.key === selectedNodeKey) ??
    diff.nodes.find((n) => n.status === 'modified' || n.status === 'added' || n.status === 'removed') ??
    diff.nodes[0];

  const nodeFindings = selectedNode
    ? audit.findings.filter((f) => f.nodeKey === selectedNode.key)
    : [];

  const changedNodes = diff.nodes.filter(
    (n) => n.status === 'added' || n.status === 'modified' || n.status === 'removed',
  );

  const handleCopyMarkdown = async () => {
    const md = formatMarkdownReport(diff, audit);
    try {
      await navigator.clipboard.writeText(md);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = md;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedMd(true);
    window.setTimeout(() => setCopiedMd(false), 1800);
  };

  return (
    <aside className="fs-inspector" aria-label="Node diff and security inspector">
      <div className="fs-inspector-bar">
        <div className="fs-segmented" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'node'}
            className="fs-seg-btn"
            data-active={activeTab === 'node' ? 'true' : 'false'}
            onClick={() => onTabChange('node')}
          >
            <FileCode2 size={13} />
            Node Diff
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'audit'}
            className="fs-seg-btn tabular"
            data-active={activeTab === 'audit' ? 'true' : 'false'}
            onClick={() => onTabChange('audit')}
          >
            <ShieldAlert size={13} />
            Audit ({audit.summary.total})
          </button>
        </div>

        <button
          type="button"
          className="fs-btn fs-btn-sm"
          onClick={handleCopyMarkdown}
          title="Copy Markdown PR review report"
        >
          {copiedMd ? <Check size={13} color="#10B981" /> : <Copy size={13} />}
          {copiedMd ? 'Copied' : 'Copy PR MD'}
        </button>
      </div>

      <div className="fs-inspector-scroll">
        {activeTab === 'node' && selectedNode ? (
          <>
            {/* Quick switcher across semantic changed nodes */}
            {changedNodes.length > 1 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {changedNodes.map((n) => {
                  const isActive = n.key === selectedNode.key;
                  const statusDot =
                    n.status === 'added'
                      ? '#10B981'
                      : n.status === 'removed'
                        ? '#F43F5E'
                        : '#F59E0B';
                  return (
                    <button
                      key={n.key}
                      type="button"
                      className="fs-btn fs-btn-sm"
                      style={{
                        background: isActive ? 'var(--bg-hover)' : 'var(--bg-canvas)',
                        borderColor: isActive ? 'var(--border-strong)' : 'var(--border-subtle)',
                        maxWidth: '100%',
                      }}
                      onClick={() => onSelectAndFocusNode(n.key)}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: statusDot,
                          flexShrink: 0,
                        }}
                      />
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          maxWidth: 150,
                        }}
                      >
                        {n.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Node Header */}
            <div className="fs-node-header-card">
              <div className="fs-node-header-row">
                <div style={{ minWidth: 0 }}>
                  <h2 className="fs-node-header-name">{selectedNode.name}</h2>
                  <div className="fs-node-header-sub">{shortNodeType(selectedNode.type)}</div>
                </div>
                <span
                  className={`fs-tag ${
                    selectedNode.status === 'added'
                      ? 'fs-tag-added'
                      : selectedNode.status === 'removed'
                        ? 'fs-tag-removed'
                        : selectedNode.status === 'modified'
                          ? 'fs-tag-modified'
                          : 'fs-tag-neutral'
                  }`}
                >
                  {selectedNode.status === 'moved_only' ? 'Moved Only' : selectedNode.status}
                </span>
              </div>

              <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                {selectedNode.summary}
                {selectedNode.previousName && (
                  <span> (was &ldquo;{selectedNode.previousName}&rdquo;)</span>
                )}
              </div>
            </div>

            {/* Security Findings on this node */}
            {nodeFindings.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <h3 className="fs-section-title">
                  <span>Security Redlines ({nodeFindings.length})</span>
                </h3>
                {nodeFindings.map((f) => (
                  <div
                    key={f.id}
                    className="fs-finding-card"
                    data-severity={f.severity}
                  >
                    <div className="fs-finding-head">
                      <span className="fs-finding-title">{f.title}</span>
                      <span
                        className={`fs-tag mono ${
                          f.severity === 'critical'
                            ? 'fs-tag-critical'
                            : f.severity === 'high'
                              ? 'fs-tag-high'
                              : 'fs-tag-neutral'
                        }`}
                      >
                        {f.ruleId}
                      </span>
                    </div>
                    <p className="fs-finding-desc">{f.description}</p>
                    {f.matchedSnippet && (
                      <div className="fs-finding-snippet">{f.matchedSnippet}</div>
                    )}
                    <p className="fs-finding-fix">Fix: {f.remediation}</p>
                  </div>
                ))}
              </div>
            )}

            {/* Credentials Changes */}
            {selectedNode.credentialChanges.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <h3 className="fs-section-title">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <KeyRound size={13} /> Credential Bindings
                  </span>
                </h3>
                <div className="fs-panel">
                  <table className="fs-table">
                    <thead>
                      <tr>
                        <th>Type</th>
                        <th>Before</th>
                        <th>After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedNode.credentialChanges.map((c) => (
                        <tr key={c.credType}>
                          <td className="mono">{c.credType}</td>
                          <td style={{ color: '#fda4af' }}>
                            {c.before ? `${c.before.name} (${c.before.id ?? '—'})` : '—'}
                          </td>
                          <td style={{ color: '#6ee7b7' }}>
                            {c.after ? `${c.after.name} (${c.after.id ?? '—'})` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Line-by-line Prompt / Code / Params Diffs */}
            {selectedNode.textDiffs.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {selectedNode.textDiffs.map((block) => (
                  <div key={block.id} className="fs-diff-block">
                    <div className="fs-diff-header">
                      <span>{block.label}</span>
                      <span className="fs-diff-counts">
                        <span style={{ color: 'var(--emerald)' }}>+{block.addedLines}</span>
                        <span style={{ color: 'var(--rose)' }}>-{block.removedLines}</span>
                      </span>
                    </div>
                    <div className="fs-diff-lines">
                      {block.lines.map((entry, idx) => (
                        <div key={idx} className="fs-diff-row" data-type={entry.type}>
                          <span className="fs-diff-ln">{entry.oldLine ?? ''}</span>
                          <span className="fs-diff-ln">{entry.newLine ?? ''}</span>
                          <span className="fs-diff-sign">
                            {entry.type === 'add' ? '+' : entry.type === 'remove' ? '-' : ''}
                          </span>
                          <span>{entry.content || ' '}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="fs-node-header-card">
                <div style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                  {selectedNode.status === 'moved_only'
                    ? 'Only canvas coordinates changed on this node. Parameters, credentials, and execution config are byte-for-byte identical.'
                    : 'No parameter or prompt changes detected on this node.'}
                </div>
              </div>
            )}
          </>
        ) : (
          /* Audit & All Changes Overview Tab */
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <h3 className="fs-section-title">
                <span>Production & Security Redlines</span>
                <span className="fs-count-chip">{audit.summary.total}</span>
              </h3>

              {audit.findings.length === 0 ? (
                <div className="fs-finding-card" data-severity="low">
                  <div className="fs-finding-head">
                    <span
                      className="fs-finding-title"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#6ee7b7' }}
                    >
                      <ShieldCheck size={14} /> All 10 production security rules passed
                    </span>
                  </div>
                </div>
              ) : (
                audit.findings.map((f) => (
                  <div
                    key={f.id}
                    className="fs-finding-card"
                    data-severity={f.severity}
                    data-clickable={f.nodeKey ? 'true' : 'false'}
                    onClick={() => {
                      if (f.nodeKey) {
                        onSelectAndFocusNode(f.nodeKey);
                        onTabChange('node');
                      }
                    }}
                  >
                    <div className="fs-finding-head">
                      <span className="fs-finding-title">{f.title}</span>
                      <span
                        className={`fs-tag mono ${
                          f.severity === 'critical'
                            ? 'fs-tag-critical'
                            : f.severity === 'high'
                              ? 'fs-tag-high'
                              : 'fs-tag-neutral'
                        }`}
                      >
                        {f.severity.toUpperCase()} · {f.ruleId}
                      </span>
                    </div>
                    <p className="fs-finding-desc">
                      {f.nodeName ? `${f.nodeName}: ` : ''}
                      {f.description}
                    </p>
                    {f.matchedSnippet && (
                      <div className="fs-finding-snippet">{f.matchedSnippet}</div>
                    )}
                  </div>
                ))
              )}
            </div>

            {/* Changed Nodes List */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <h3 className="fs-section-title">
                <span>Semantic Node Changes</span>
                <span className="fs-count-chip">{changedNodes.length}</span>
              </h3>
              {changedNodes.length === 0 ? (
                <div className="fs-node-header-card" style={{ color: 'var(--ink-secondary)' }}>
                  Zero semantic node changes. All diffs were position/metadata noise.
                </div>
              ) : (
                <div className="fs-list">
                  {changedNodes.map((n) => (
                    <button
                      key={n.key}
                      type="button"
                      className="fs-list-row"
                      onClick={() => {
                        onSelectAndFocusNode(n.key);
                        onTabChange('node');
                      }}
                    >
                      <div className="fs-list-row-left">
                        <span className="fs-list-row-name">{n.name}</span>
                        <span className="fs-list-row-sub">{n.summary}</span>
                      </div>
                      <span
                        className={`fs-tag ${
                          n.status === 'added'
                            ? 'fs-tag-added'
                            : n.status === 'removed'
                              ? 'fs-tag-removed'
                              : 'fs-tag-modified'
                        }`}
                      >
                        {n.status}
                        <ChevronRight size={12} />
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Workflow Settings Diffs */}
            {diff.settingDiffs.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <h3 className="fs-section-title">
                  <span>Workflow Settings Diff</span>
                  <span className="fs-count-chip">{diff.settingDiffs.length}</span>
                </h3>
                <div className="fs-panel">
                  <table className="fs-table">
                    <thead>
                      <tr>
                        <th>Setting</th>
                        <th>Before</th>
                        <th>After</th>
                      </tr>
                    </thead>
                    <tbody>
                      {diff.settingDiffs.map((s) => (
                        <tr key={s.field}>
                          <td className="mono">{s.field}</td>
                          <td className="mono" style={{ color: '#fda4af' }}>
                            {JSON.stringify(s.before)}
                          </td>
                          <td className="mono" style={{ color: '#6ee7b7' }}>
                            {JSON.stringify(s.after)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
