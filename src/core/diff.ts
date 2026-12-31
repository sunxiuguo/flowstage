import { isPureDynamicSecretRef, redactSecret } from './audit';
import {
  collapseDiffContext,
  computeLineDiff,
  extractSemanticTextFields,
  omitExtractedFieldsFromParams,
} from './lineDiff';
import {
  canonicalizeValue,
  getNodeKey,
  stableStringify,
  stripNodeNoise,
} from './normalize';
import type {
  ChangeCategory,
  CredentialChange,
  EdgeDiff,
  N8nConnectionEndpoint,
  N8nNode,
  N8nWorkflow,
  NodeDiff,
  NodeDiffStatus,
  TextBlockDiff,
  WorkflowDiffResult,
  WorkflowSettingDiff,
} from './types';

function diffCredentials(
  baseNode?: N8nNode,
  headNode?: N8nNode,
): CredentialChange[] {
  const baseCreds = baseNode?.credentials ?? {};
  const headCreds = headNode?.credentials ?? {};
  const allTypes = new Set([...Object.keys(baseCreds), ...Object.keys(headCreds)]);
  const changes: CredentialChange[] = [];

  for (const credType of Array.from(allTypes).sort()) {
    const before = baseCreds[credType];
    const after = headCreds[credType];
    if (!before && after) {
      changes.push({ credType, status: 'added', after });
    } else if (before && !after) {
      changes.push({ credType, status: 'removed', before });
    } else if (
      before &&
      after &&
      (before.id !== after.id || before.name !== after.name)
    ) {
      changes.push({ credType, status: 'modified', before, after });
    }
  }
  return changes;
}

const DIFF_SENSITIVE_HEADER_NAME_REGEX =
  /"name"\s*:\s*"([^"]*(?:authorization|api[-_]?key|x-api-key|x-auth-token|x-access-token|secret|token|password|passwd|bearer|signature)[^"]*)"/i;
const DIFF_JSON_VALUE_LINE_REGEX = /^(\s*"value"\s*:\s*")((?:\\.|[^"\\])*)("(?:,)?\s*)$/;

function scrubSensitiveHeaderValuesBeforeCollapse(entries: ReturnType<typeof computeLineDiff>) {
  let pendingSensitiveHeader = false;
  return entries.map((entry) => {
    let content = entry.content;
    if (DIFF_SENSITIVE_HEADER_NAME_REGEX.test(content)) {
      pendingSensitiveHeader = true;
    } else if (pendingSensitiveHeader) {
      const m = content.match(DIFF_JSON_VALUE_LINE_REGEX);
      if (m) {
        let decoded = m[2];
        try {
          decoded = JSON.parse(`"${m[2]}"`) as string;
        } catch {
          decoded = m[2];
        }
        if (decoded.trim() && !isPureDynamicSecretRef(decoded)) {
          content = `${m[1]}${redactSecret(decoded)}${m[3]}`;
        }
        if (entry.type !== 'remove') {
          pendingSensitiveHeader = false;
        }
      } else if (/[{}]/.test(content)) {
        pendingSensitiveHeader = false;
      }
    }
    return content === entry.content ? entry : { ...entry, content };
  });
}

function buildTextBlockDiff(
  id: string,
  label: string,
  fieldPath: string,
  kind: 'prompt' | 'code' | 'json',
  language: TextBlockDiff['language'],
  oldText: string,
  newText: string,
  collapse = true,
): TextBlockDiff | null {
  if (oldText === newText) return null;
  const computedLines = computeLineDiff(oldText, newText);
  const rawLines =
    kind === 'json' ? scrubSensitiveHeaderValuesBeforeCollapse(computedLines) : computedLines;
  let addedLines = 0;
  let removedLines = 0;
  for (const entry of rawLines) {
    if (entry.type === 'add') addedLines += 1;
    else if (entry.type === 'remove') removedLines += 1;
  }
  if (addedLines === 0 && removedLines === 0) return null;

  const lines = collapse && rawLines.length > 24 ? collapseDiffContext(rawLines, 3) : rawLines;
  return {
    id,
    label,
    fieldPath,
    kind,
    language,
    addedLines,
    removedLines,
    lines,
  };
}

function buildNodeDiff(baseNode?: N8nNode, headNode?: N8nNode): NodeDiff {
  const activeNode = (headNode ?? baseNode)!;
  const key = getNodeKey(activeNode);
  const id = activeNode.id ?? key;
  const position: [number, number] = headNode?.position ?? baseNode?.position ?? [0, 0];

  if (!baseNode && headNode) {
    const textDiffs: TextBlockDiff[] = [];
    const extracted = extractSemanticTextFields(headNode);
    const extractedPaths = new Set(extracted.map((f) => f.fieldPath));
    for (const field of extracted) {
      const block = buildTextBlockDiff(
        `${key}:${field.key}`,
        field.label,
        field.fieldPath,
        field.kind,
        field.language,
        '',
        field.value,
        false,
      );
      if (block) textDiffs.push(block);
    }

    const remainingParams = omitExtractedFieldsFromParams(headNode.parameters, extractedPaths);
    if (Object.keys(remainingParams).length > 0) {
      const block = buildTextBlockDiff(
        `${key}:params`,
        'Parameters JSON',
        'parameters',
        'json',
        'json',
        '',
        stableStringify(remainingParams),
        false,
      );
      if (block) textDiffs.push(block);
    }

    const credentialChanges = diffCredentials(undefined, headNode);
    const categories: ChangeCategory[] = [];
    if (extracted.some((f) => f.kind === 'prompt')) categories.push('prompt');
    if (extracted.some((f) => f.kind === 'code')) categories.push('code');
    if (Object.keys(remainingParams).length > 0) categories.push('params');
    if (credentialChanges.length > 0) categories.push('credentials');

    return {
      key,
      id,
      name: headNode.name,
      type: headNode.type,
      status: 'added',
      categories,
      headNode,
      position,
      textDiffs,
      credentialChanges,
      summary: `Added ${shortNodeType(headNode.type)} node`,
    };
  }

  if (baseNode && !headNode) {
    const textDiffs: TextBlockDiff[] = [];
    const extracted = extractSemanticTextFields(baseNode);
    const extractedPaths = new Set(extracted.map((f) => f.fieldPath));
    for (const field of extracted) {
      const block = buildTextBlockDiff(
        `${key}:${field.key}`,
        field.label,
        field.fieldPath,
        field.kind,
        field.language,
        field.value,
        '',
        false,
      );
      if (block) textDiffs.push(block);
    }

    const remainingParams = omitExtractedFieldsFromParams(baseNode.parameters, extractedPaths);
    if (Object.keys(remainingParams).length > 0) {
      const block = buildTextBlockDiff(
        `${key}:params`,
        'Parameters JSON',
        'parameters',
        'json',
        'json',
        stableStringify(remainingParams),
        '',
        false,
      );
      if (block) textDiffs.push(block);
    }

    const credentialChanges = diffCredentials(baseNode, undefined);
    return {
      key,
      id,
      name: baseNode.name,
      type: baseNode.type,
      status: 'removed',
      categories: [],
      baseNode,
      position,
      textDiffs,
      credentialChanges,
      summary: `Removed ${shortNodeType(baseNode.type)} node`,
    };
  }

  // Both baseNode and headNode exist
  const b = baseNode!;
  const h = headNode!;
  const baseBody = stableStringify(stripNodeNoise(b), 0);
  const headBody = stableStringify(stripNodeNoise(h), 0);

  const bx = b.position?.[0] ?? 0;
  const by = b.position?.[1] ?? 0;
  const hx = h.position?.[0] ?? 0;
  const hy = h.position?.[1] ?? 0;
  const moved = bx !== hx || by !== hy;
  const positionDelta = moved ? { dx: Math.round(hx - bx), dy: Math.round(hy - by) } : undefined;

  if (baseBody === headBody) {
    const status: NodeDiffStatus = moved ? 'moved_only' : 'unchanged';
    return {
      key,
      id,
      name: h.name,
      type: h.type,
      status,
      categories: [],
      baseNode: b,
      headNode: h,
      position,
      positionDelta,
      textDiffs: [],
      credentialChanges: [],
      summary: moved
        ? `Moved (${positionDelta!.dx >= 0 ? '+' : ''}${positionDelta!.dx}, ${positionDelta!.dy >= 0 ? '+' : ''}${positionDelta!.dy}px)`
        : 'No changes',
    };
  }

  // Semantic modification detected
  const categories = new Set<ChangeCategory>();
  const textDiffs: TextBlockDiff[] = [];

  if (b.name !== h.name) {
    categories.add('renamed');
  }

  const baseFields = extractSemanticTextFields(b);
  const headFields = extractSemanticTextFields(h);
  const baseFieldMap = new Map(baseFields.map((f) => [f.key, f]));
  const headFieldMap = new Map(headFields.map((f) => [f.key, f]));
  const allFieldKeys = new Set([...baseFieldMap.keys(), ...headFieldMap.keys()]);
  const extractedPaths = new Set<string>();

  for (const fieldKey of Array.from(allFieldKeys).sort()) {
    const bf = baseFieldMap.get(fieldKey);
    const hf = headFieldMap.get(fieldKey);
    const ref = (hf ?? bf)!;
    extractedPaths.add(ref.fieldPath);
    const oldVal = bf?.value ?? '';
    const newVal = hf?.value ?? '';
    const block = buildTextBlockDiff(
      `${key}:${fieldKey}`,
      ref.label,
      ref.fieldPath,
      ref.kind,
      ref.language,
      oldVal,
      newVal,
      true,
    );
    if (block) {
      textDiffs.push(block);
      categories.add(ref.kind);
    }
  }

  // Remaining parameters JSON diff
  const baseRestParams = omitExtractedFieldsFromParams(b.parameters, extractedPaths);
  const headRestParams = omitExtractedFieldsFromParams(h.parameters, extractedPaths);
  const baseRestStr = stableStringify(baseRestParams);
  const headRestStr = stableStringify(headRestParams);
  if (baseRestStr !== headRestStr) {
    const block = buildTextBlockDiff(
      `${key}:params`,
      'Parameters JSON',
      'parameters',
      'json',
      'json',
      baseRestStr,
      headRestStr,
      true,
    );
    if (block) {
      textDiffs.push(block);
      categories.add('params');
    }
  }

  // Credential diff
  const credentialChanges = diffCredentials(b, h);
  if (credentialChanges.length > 0) {
    categories.add('credentials');
  }

  // Node-level config diff (disabled, retryOnFail, typeVersion, onError, notes, etc.)
  const configKeys = [
    'type',
    'typeVersion',
    'disabled',
    'retryOnFail',
    'maxTries',
    'continueOnFail',
    'onError',
    'notes',
  ] as const;
  const baseConfig: Record<string, unknown> = {};
  const headConfig: Record<string, unknown> = {};
  let configChanged = false;
  for (const ck of configKeys) {
    const bv = b[ck];
    const hv = h[ck];
    if (stableStringify(bv ?? null, 0) !== stableStringify(hv ?? null, 0)) {
      configChanged = true;
      baseConfig[ck] = bv ?? null;
      headConfig[ck] = hv ?? null;
    }
  }
  if (configChanged) {
    categories.add('config');
    const block = buildTextBlockDiff(
      `${key}:config`,
      'Node Execution Config',
      'config',
      'json',
      'json',
      stableStringify(baseConfig),
      stableStringify(headConfig),
      false,
    );
    if (block) textDiffs.push(block);
  }

  const catList = Array.from(categories);
  const summaryParts: string[] = [];
  if (categories.has('prompt')) summaryParts.push('Prompt');
  if (categories.has('code')) summaryParts.push('Code');
  if (categories.has('params')) summaryParts.push('Params');
  if (categories.has('credentials')) summaryParts.push('Credentials');
  if (categories.has('config')) summaryParts.push('Config');
  if (categories.has('renamed')) summaryParts.push(`Renamed from "${b.name}"`);

  return {
    key,
    id,
    name: h.name,
    previousName: b.name !== h.name ? b.name : undefined,
    type: h.type,
    status: 'modified',
    categories: catList,
    baseNode: b,
    headNode: h,
    position,
    positionDelta,
    textDiffs,
    credentialChanges,
    summary: summaryParts.length > 0 ? `${summaryParts.join(' + ')} updated` : 'Node updated',
  };
}

interface CanonicalEdge {
  id: string;
  sourceKey: string;
  sourceName: string;
  targetKey: string;
  targetName: string;
  connectionType: string;
  sourceIndex: number;
  targetIndex: number;
}

function extractEdges(workflow: N8nWorkflow): Map<string, CanonicalEdge> {
  const nameToKey = new Map<string, string>();
  for (const node of workflow.nodes) {
    nameToKey.set(node.name, getNodeKey(node));
  }

  const edges = new Map<string, CanonicalEdge>();
  const connections = workflow.connections ?? {};

  for (const [sourceName, byType] of Object.entries(connections)) {
    if (!byType || typeof byType !== 'object') continue;
    const sourceKey = nameToKey.get(sourceName) ?? `name::${sourceName}`;

    for (const [connectionType, outputs] of Object.entries(byType)) {
      if (!Array.isArray(outputs)) continue;
      outputs.forEach((branch, sourceIndex) => {
        if (!Array.isArray(branch)) return;
        branch.forEach((endpoint: N8nConnectionEndpoint) => {
          if (!endpoint || typeof endpoint.node !== 'string') return;
          const targetName = endpoint.node;
          const targetKey = nameToKey.get(targetName) ?? `name::${targetName}`;
          const targetIndex = typeof endpoint.index === 'number' ? endpoint.index : 0;
          const edgeId = `${sourceKey}::${connectionType}::${sourceIndex}->${targetKey}::${endpoint.type ?? connectionType}::${targetIndex}`;
          edges.set(edgeId, {
            id: edgeId,
            sourceKey,
            sourceName,
            targetKey,
            targetName,
            connectionType,
            sourceIndex,
            targetIndex,
          });
        });
      });
    }
  }

  return edges;
}

function diffWorkflowSettings(base: N8nWorkflow, head: N8nWorkflow): WorkflowSettingDiff[] {
  const diffs: WorkflowSettingDiff[] = [];
  if (Boolean(base.active) !== Boolean(head.active)) {
    diffs.push({
      field: 'active',
      before: Boolean(base.active),
      after: Boolean(head.active),
    });
  }

  const baseSettings = (canonicalizeValue(base.settings ?? {}) ?? {}) as Record<string, unknown>;
  const headSettings = (canonicalizeValue(head.settings ?? {}) ?? {}) as Record<string, unknown>;
  const allKeys = new Set([...Object.keys(baseSettings), ...Object.keys(headSettings)]);

  for (const field of Array.from(allKeys).sort()) {
    const bv = baseSettings[field];
    const hv = headSettings[field];
    if (stableStringify(bv ?? null, 0) !== stableStringify(hv ?? null, 0)) {
      diffs.push({
        field: `settings.${field}`,
        before: bv ?? null,
        after: hv ?? null,
      });
    }
  }

  return diffs;
}

export function shortNodeType(type: string): string {
  const clean = type.replace(/^@n8n\/n8n-nodes-langchain\./, 'ai.')
    .replace(/^n8n-nodes-base\./, '');
  return clean;
}

export function diffWorkflows(base: N8nWorkflow, head: N8nWorkflow): WorkflowDiffResult {
  const baseMap = new Map<string, N8nNode>();
  const headMap = new Map<string, N8nNode>();

  for (const node of base.nodes) {
    baseMap.set(getNodeKey(node), node);
  }
  for (const node of head.nodes) {
    headMap.set(getNodeKey(node), node);
  }

  const orderedKeys: string[] = [];
  const seen = new Set<string>();
  for (const node of head.nodes) {
    const k = getNodeKey(node);
    if (!seen.has(k)) {
      seen.add(k);
      orderedKeys.push(k);
    }
  }
  for (const node of base.nodes) {
    const k = getNodeKey(node);
    if (!seen.has(k)) {
      seen.add(k);
      orderedKeys.push(k);
    }
  }

  const nodes: NodeDiff[] = orderedKeys.map((k) =>
    buildNodeDiff(baseMap.get(k), headMap.get(k)),
  );

  // Edges
  const baseEdges = extractEdges(base);
  const headEdges = extractEdges(head);
  const allEdgeIds = new Set([...baseEdges.keys(), ...headEdges.keys()]);
  const edges: EdgeDiff[] = [];

  for (const edgeId of Array.from(allEdgeIds).sort()) {
    const be = baseEdges.get(edgeId);
    const he = headEdges.get(edgeId);
    if (!be && he) {
      edges.push({ ...he, status: 'added' });
    } else if (be && !he) {
      edges.push({ ...be, status: 'removed' });
    } else if (be && he) {
      edges.push({ ...he, status: 'unchanged' });
    }
  }

  const settingDiffs = diffWorkflowSettings(base, head);

  // Summary statistics
  let addedNodes = 0;
  let removedNodes = 0;
  let modifiedNodes = 0;
  let movedOnlyNodes = 0;
  let unchangedNodes = 0;
  let semanticChangedLines = settingDiffs.length;

  for (const n of nodes) {
    if (n.status === 'added') addedNodes += 1;
    else if (n.status === 'removed') removedNodes += 1;
    else if (n.status === 'modified') modifiedNodes += 1;
    else if (n.status === 'moved_only') movedOnlyNodes += 1;
    else unchangedNodes += 1;

    for (const block of n.textDiffs) {
      semanticChangedLines += block.addedLines + block.removedLines;
    }
    semanticChangedLines += n.credentialChanges.length;
  }

  let addedEdges = 0;
  let removedEdges = 0;
  for (const e of edges) {
    if (e.status === 'added') addedEdges += 1;
    else if (e.status === 'removed') removedEdges += 1;
  }
  semanticChangedLines += addedEdges + removedEdges;

  // Compute raw git-diff line churn (pretty JSON diff without noise stripping)
  const rawDiff = computeLineDiff(
    JSON.stringify(base, null, 2),
    JSON.stringify(head, null, 2),
  );
  let rawJsonChangedLines = 0;
  for (const line of rawDiff) {
    if (line.type === 'add' || line.type === 'remove') {
      rawJsonChangedLines += 1;
    }
  }

  const noiseReductionPercent =
    rawJsonChangedLines > 0
      ? Math.max(
          0,
          Math.min(
            99,
            Math.round(
              ((rawJsonChangedLines - Math.min(rawJsonChangedLines, semanticChangedLines)) /
                rawJsonChangedLines) *
                100,
            ),
          ),
        )
      : 0;

  return {
    workflowName: head.name ?? base.name ?? 'Untitled Workflow',
    baseName: base.name ?? 'Base Workflow',
    headName: head.name ?? 'Head Workflow',
    nodes,
    edges,
    settingDiffs,
    summary: {
      totalNodes: nodes.length,
      addedNodes,
      removedNodes,
      modifiedNodes,
      movedOnlyNodes,
      unchangedNodes,
      addedEdges,
      removedEdges,
      settingChanges: settingDiffs.length,
      rawJsonChangedLines,
      semanticChangedLines,
      noiseReductionPercent,
    },
  };
}
