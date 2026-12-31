import { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import {
  Bot,
  Code2,
  Database,
  FileSpreadsheet,
  GitBranch,
  Globe,
  MessageSquare,
  ShieldAlert,
  Sparkles,
  Terminal,
  Webhook,
  Workflow,
} from 'lucide-react';
import { shortNodeType } from '../core';
import type { AuditSeverity, NodeDiff } from '../core';

export interface FlowStageNodeData extends Record<string, unknown> {
  nodeDiff: NodeDiff;
  highestSeverity?: AuditSeverity;
  findingCount: number;
  hidePositionNoise: boolean;
}

function getNodeIcon(type: string) {
  const t = type.toLowerCase();
  if (t.includes('webhook')) return <Webhook size={14} />;
  if (t.includes('agent')) return <Bot size={14} />;
  if (t.includes('langchain') || t.includes('openai') || t.includes('anthropic')) {
    return <Sparkles size={14} />;
  }
  if (t.includes('code') || t.includes('function')) return <Code2 size={14} />;
  if (t.includes('executecommand') || t.includes('ssh')) return <Terminal size={14} />;
  if (t.includes('postgres') || t.includes('mysql') || t.includes('vector') || t.includes('memory')) {
    return <Database size={14} />;
  }
  if (t.includes('slack')) return <MessageSquare size={14} />;
  if (t.includes('if') || t.includes('switch')) return <GitBranch size={14} />;
  if (t.includes('http')) return <Globe size={14} />;
  if (t.includes('spreadsheet')) return <FileSpreadsheet size={14} />;
  return <Workflow size={14} />;
}

export const WorkflowNode = memo(function WorkflowNode({
  data,
  selected,
}: NodeProps) {
  const nodeData = data as FlowStageNodeData;
  const { nodeDiff, highestSeverity, findingCount, hidePositionNoise } = nodeData;

  const isFolded =
    hidePositionNoise &&
    (nodeDiff.status === 'moved_only' || nodeDiff.status === 'unchanged') &&
    findingCount === 0;

  return (
    <div
      className="fs-node"
      data-status={nodeDiff.status}
      data-folded={isFolded ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      data-testid={`flow-node-${nodeDiff.key}`}
    >
      <Handle type="target" position={Position.Left} />
      <div className="fs-node-stripe" />
      <div className="fs-node-body">
        <div className="fs-node-top">
          <span className="fs-node-icon">{getNodeIcon(nodeDiff.type)}</span>
          <div className="fs-node-titles">
            <div className="fs-node-name" title={nodeDiff.name}>
              {nodeDiff.name}
            </div>
            {!isFolded && (
              <div className="fs-node-type" title={nodeDiff.type}>
                {shortNodeType(nodeDiff.type)}
              </div>
            )}
          </div>
        </div>

        {!isFolded && (
          <div className="fs-node-tags">
            {nodeDiff.status === 'added' && <span className="fs-tag fs-tag-added">+ Added</span>}
            {nodeDiff.status === 'removed' && (
              <span className="fs-tag fs-tag-removed">- Removed</span>
            )}
            {nodeDiff.status === 'modified' && (
              <span className="fs-tag fs-tag-modified">~ Modified</span>
            )}
            {nodeDiff.status === 'moved_only' && nodeDiff.positionDelta && (
              <span className="fs-tag fs-tag-neutral tabular">
                Moved {nodeDiff.positionDelta.dx >= 0 ? '+' : ''}
                {nodeDiff.positionDelta.dx},{nodeDiff.positionDelta.dy >= 0 ? '+' : ''}
                {nodeDiff.positionDelta.dy}
              </span>
            )}

            {nodeDiff.categories.includes('prompt') && (
              <span className="fs-tag fs-tag-neutral">Prompt</span>
            )}
            {nodeDiff.categories.includes('code') && (
              <span className="fs-tag fs-tag-neutral">Code</span>
            )}
            {nodeDiff.categories.includes('credentials') && (
              <span className="fs-tag fs-tag-neutral">Creds</span>
            )}

            {findingCount > 0 && highestSeverity && (
              <span
                className={`fs-tag ${
                  highestSeverity === 'critical' ? 'fs-tag-critical' : 'fs-tag-high'
                }`}
              >
                <ShieldAlert size={11} />
                {highestSeverity.toUpperCase()}
                {findingCount > 1 ? ` ×${findingCount}` : ''}
              </span>
            )}
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Right} />
    </div>
  );
});
