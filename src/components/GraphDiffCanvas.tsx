import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Crosshair, LayoutGrid, Maximize2 } from 'lucide-react';
import type { AuditResult, AuditSeverity, WorkflowDiffResult } from '../core';
import { computeAutoTidyPositions } from '../utils/layout';
import { WorkflowNode, type FlowStageNodeData } from './WorkflowNode';

interface GraphDiffCanvasProps {
  diff: WorkflowDiffResult;
  audit: AuditResult;
  selectedNodeKey: string | null;
  focusTrigger: { nodeKey: string; seq: number } | null;
  hidePositionNoise: boolean;
  sampleId: string;
  onSelectNode: (nodeKey: string) => void;
}

const nodeTypes = {
  flowstage: WorkflowNode,
};

const SEVERITY_PRIORITY: Record<AuditSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

function GraphDiffInner({
  diff,
  audit,
  selectedNodeKey,
  focusTrigger,
  hidePositionNoise,
  sampleId,
  onSelectNode,
}: GraphDiffCanvasProps) {
  const { fitView, setCenter, getNodes } = useReactFlow();
  const [layoutMode, setLayoutMode] = useState<'tidy' | 'original'>('tidy');
  const paneRef = useRef<HTMLDivElement | null>(null);

  const findingsByNode = useMemo(() => {
    const map = new Map<string, { count: number; highest?: AuditSeverity }>();
    for (const f of audit.findings) {
      if (!f.nodeKey) continue;
      const existing = map.get(f.nodeKey);
      if (!existing) {
        map.set(f.nodeKey, { count: 1, highest: f.severity });
      } else {
        existing.count += 1;
        if (
          !existing.highest ||
          SEVERITY_PRIORITY[f.severity] < SEVERITY_PRIORITY[existing.highest]
        ) {
          existing.highest = f.severity;
        }
      }
    }
    return map;
  }, [audit.findings]);

  const tidyPositions = useMemo(
    () => computeAutoTidyPositions(diff.nodes, diff.edges),
    [diff.nodes, diff.edges],
  );

  const flowNodes: Array<Node<FlowStageNodeData>> = useMemo(() => {
    return diff.nodes.map((nodeDiff) => {
      const findingMeta = findingsByNode.get(nodeDiff.key);
      const tidyPos = tidyPositions.get(nodeDiff.key);
      const position =
        layoutMode === 'tidy' && tidyPos
          ? tidyPos
          : { x: nodeDiff.position[0] ?? 0, y: nodeDiff.position[1] ?? 0 };

      return {
        id: nodeDiff.key,
        type: 'flowstage',
        position,
        selected: selectedNodeKey === nodeDiff.key,
        data: {
          nodeDiff,
          highestSeverity: findingMeta?.highest,
          findingCount: findingMeta?.count ?? 0,
          hidePositionNoise,
        },
      };
    });
  }, [diff.nodes, findingsByNode, tidyPositions, layoutMode, selectedNodeKey, hidePositionNoise]);

  const flowEdges: Edge[] = useMemo(() => {
    return diff.edges.map((e) => {
      const isAdded = e.status === 'added';
      const isRemoved = e.status === 'removed';
      const isAiEdge = e.connectionType !== 'main';

      let stroke = hidePositionNoise ? 'rgba(148, 163, 184, 0.28)' : 'rgba(148, 163, 184, 0.48)';
      let strokeWidth = 1.5;
      let dash: string | undefined = isAiEdge ? '3 3' : undefined;

      if (isAdded) {
        stroke = '#10B981';
        strokeWidth = 2.4;
        dash = undefined;
      } else if (isRemoved) {
        stroke = '#F43F5E';
        strokeWidth = 2.2;
        dash = '6 4';
      }

      return {
        id: e.id,
        source: e.sourceKey,
        target: e.targetKey,
        type: 'smoothstep',
        animated: isAdded,
        label: isAiEdge ? e.connectionType.replace(/^ai_/, '') : undefined,
        labelStyle: isAiEdge
          ? { fill: '#9ba1ae', fontSize: 10, fontFamily: 'JetBrains Mono, monospace' }
          : undefined,
        labelBgStyle: isAiEdge ? { fill: '#101217', fillOpacity: 0.9 } : undefined,
        style: {
          stroke,
          strokeWidth,
          strokeDasharray: dash,
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 15,
          height: 15,
          color: stroke,
        },
      };
    });
  }, [diff.edges, hidePositionNoise]);

  const changedKeys = useMemo(
    () =>
      diff.nodes
        .filter((n) => n.status === 'added' || n.status === 'modified' || n.status === 'removed')
        .map((n) => n.key),
    [diff.nodes],
  );

  const focusChangedNodes = useCallback(() => {
    if (changedKeys.length > 0) {
      fitView({
        nodes: changedKeys.map((id) => ({ id })),
        padding: 0.34,
        maxZoom: 1.05,
        duration: 320,
      });
    } else {
      fitView({ padding: 0.2, duration: 320 });
    }
  }, [changedKeys, fitView]);

  const fitAllNodes = useCallback(() => {
    fitView({ padding: 0.18, maxZoom: 1.0, duration: 320 });
  }, [fitView]);

  const fitPreferredView = useCallback(
    (duration = 240) => {
      if (changedKeys.length > 0) {
        fitView({
          nodes: changedKeys.map((id) => ({ id })),
          padding: 0.16,
          maxZoom: 1.08,
          duration,
        });
      } else {
        fitView({ padding: 0.16, maxZoom: 1.02, duration });
      }
    },
    [changedKeys, fitView],
  );

  // Fit cleanly on sample or layout change — focus on changed cluster so key diffs fill viewport
  useEffect(() => {
    const timer = window.setTimeout(() => fitPreferredView(220), 80);
    return () => window.clearTimeout(timer);
  }, [sampleId, layoutMode, fitPreferredView]);

  // Re-fit smoothly if viewport resizes (e.g. desktop <-> mobile orientation)
  useEffect(() => {
    const el = paneRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let rafId = 0;
    const ro = new ResizeObserver(() => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => fitPreferredView(0));
    });
    ro.observe(el);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [fitPreferredView]);

  // Smoothly center on explicitly clicked finding/node from Inspector
  useEffect(() => {
    if (!focusTrigger) return;
    const rfNode = getNodes().find((n) => n.id === focusTrigger.nodeKey);
    if (rfNode) {
      setCenter(rfNode.position.x + 120, rfNode.position.y + 42, {
        zoom: 0.98,
        duration: 300,
      });
    }
  }, [focusTrigger, getNodes, setCenter]);

  const minimapNodeColor = useCallback((n: Node) => {
    const d = n.data as FlowStageNodeData | undefined;
    const status = d?.nodeDiff?.status;
    if (status === 'added') return '#10B981';
    if (status === 'modified') return '#F59E0B';
    if (status === 'removed') return '#F43F5E';
    return '#334155';
  }, []);

  return (
    <div className="fs-canvas-pane" ref={paneRef}>
      <div className="fs-canvas-hud">
        <div className="fs-hud-group" aria-label="Diff summary">
          <span className="fs-stat-chip fs-stat-added">+{diff.summary.addedNodes} added</span>
          <span className="fs-stat-chip fs-stat-modified">~{diff.summary.modifiedNodes} modified</span>
          <span className="fs-stat-chip fs-stat-removed">-{diff.summary.removedNodes} removed</span>
          {diff.summary.movedOnlyNodes > 0 && (
            <span className="fs-stat-chip fs-stat-noise fs-hide-xs">
              {diff.summary.movedOnlyNodes} moved {hidePositionNoise ? 'folded' : 'shown'} ·{' '}
              {diff.summary.noiseReductionPercent}% less churn
            </span>
          )}
        </div>

        <div className="fs-hud-group">
          <button
            type="button"
            className="fs-btn fs-btn-sm fs-btn-ghost"
            onClick={focusChangedNodes}
            title="Zoom to changed nodes"
          >
            <Crosshair size={13} />
            <span>
              Focus<span className="fs-hide-xs"> Changes</span>
            </span>
          </button>
          <button
            type="button"
            className="fs-btn fs-btn-sm fs-btn-ghost fs-hide-xs"
            onClick={fitAllNodes}
            title="Fit full graph"
          >
            <Maximize2 size={13} />
            Fit All
          </button>
          <button
            type="button"
            className="fs-btn fs-btn-sm fs-btn-ghost"
            onClick={() => setLayoutMode((m) => (m === 'tidy' ? 'original' : 'tidy'))}
            title="Toggle between tidy topological layout and raw n8n coordinates"
          >
            <LayoutGrid size={13} />
            {layoutMode === 'tidy' ? 'Tidy' : 'Raw Coords'}
          </button>
        </div>
      </div>

      <ReactFlow
        nodes={flowNodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        onNodeClick={(_, node) => onSelectNode(node.id)}
        onInit={() => {
          window.requestAnimationFrame(() => fitPreferredView(0));
        }}
        minZoom={0.22}
        maxZoom={1.7}
        proOptions={{ hideAttribution: true }}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1.2}
          color="rgba(148, 163, 184, 0.16)"
        />
        <Controls showInteractive={false} position="bottom-left" />
        <MiniMap
          position="bottom-right"
          nodeColor={minimapNodeColor}
          maskColor="rgba(11, 12, 15, 0.72)"
          pannable
          zoomable
        />
      </ReactFlow>
    </div>
  );
}

export function GraphDiffCanvas(props: GraphDiffCanvasProps) {
  return (
    <ReactFlowProvider>
      <GraphDiffInner {...props} />
    </ReactFlowProvider>
  );
}
