import type { N8nNode, N8nWorkflow } from './types';

export const WORKFLOW_NOISE_KEYS = new Set([
  'versionId',
  'updatedAt',
  'createdAt',
  'meta',
  'pinData',
  'staticData',
  'id',
  'triggerCount',
  'tags',
]);

export const NODE_NOISE_KEYS = new Set(['position', 'notesInFlow']);

export function parseWorkflowJson(raw: string, label = 'Workflow JSON'): N8nWorkflow {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid JSON syntax';
    throw new Error(`${label} parse failed: ${message}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object representing an n8n workflow.`);
  }

  const candidate = parsed as Record<string, unknown>;
  if (!Array.isArray(candidate.nodes)) {
    throw new Error(`${label} is missing a valid "nodes" array.`);
  }

  for (let i = 0; i < candidate.nodes.length; i += 1) {
    const node = candidate.nodes[i];
    if (!node || typeof node !== 'object' || Array.isArray(node)) {
      throw new Error(`${label}: node at index ${i} must be an object.`);
    }
    const n = node as Record<string, unknown>;
    if (typeof n.name !== 'string' || typeof n.type !== 'string') {
      throw new Error(`${label}: node at index ${i} is missing required "name" or "type".`);
    }
  }

  const connections =
    candidate.connections &&
    typeof candidate.connections === 'object' &&
    !Array.isArray(candidate.connections)
      ? (candidate.connections as N8nWorkflow['connections'])
      : {};

  return {
    ...(candidate as unknown as N8nWorkflow),
    nodes: candidate.nodes as N8nNode[],
    connections,
  };
}

export function isWorkflowObject(value: unknown): value is N8nWorkflow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    Array.isArray(obj.nodes) &&
    obj.nodes.every(
      (n) =>
        n &&
        typeof n === 'object' &&
        typeof (n as Record<string, unknown>).name === 'string' &&
        typeof (n as Record<string, unknown>).type === 'string',
    )
  );
}

export function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    const keys = Object.keys(record).sort();
    for (const key of keys) {
      const val = record[key];
      if (val !== undefined) {
        sorted[key] = canonicalizeValue(val);
      }
    }
    return sorted;
  }
  return value;
}

export function stableStringify(value: unknown, indent = 2): string {
  return JSON.stringify(canonicalizeValue(value), null, indent);
}

export function stripNodeNoise(node: N8nNode): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (NODE_NOISE_KEYS.has(key)) continue;
    if (value === undefined) continue;
    cleaned[key] = canonicalizeValue(value);
  }
  return canonicalizeValue(cleaned) as Record<string, unknown>;
}

export function stripWorkflowNoise(workflow: N8nWorkflow): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(workflow)) {
    if (WORKFLOW_NOISE_KEYS.has(key)) continue;
    if (key === 'nodes' && Array.isArray(value)) {
      cleaned.nodes = (value as N8nNode[]).map((n) => stripNodeNoise(n));
    } else if (value !== undefined) {
      cleaned[key] = canonicalizeValue(value);
    }
  }
  return canonicalizeValue(cleaned) as Record<string, unknown>;
}

export function getNodeKey(node: N8nNode): string {
  return node.id && node.id.trim().length > 0 ? node.id.trim() : `name::${node.name}`;
}

export function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
