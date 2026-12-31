import type { EdgeDiff, NodeDiff } from '../core';

export function computeAutoTidyPositions(
  nodes: NodeDiff[],
  edges: EdgeDiff[],
): Map<string, { x: number; y: number }> {
  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  const nodeKeys = new Set(nodes.map((n) => n.key));

  for (const n of nodes) {
    inDegree.set(n.key, 0);
    adjacency.set(n.key, []);
  }

  for (const e of edges) {
    if (!nodeKeys.has(e.sourceKey) || !nodeKeys.has(e.targetKey)) continue;
    if (e.sourceKey === e.targetKey) continue;
    adjacency.get(e.sourceKey)!.push(e.targetKey);
    inDegree.set(e.targetKey, (inDegree.get(e.targetKey) ?? 0) + 1);
  }

  // Kahn topological layering
  const level = new Map<string, number>();
  const queue: string[] = [];

  for (const n of nodes) {
    if ((inDegree.get(n.key) ?? 0) === 0) {
      queue.push(n.key);
      level.set(n.key, 0);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const curr = queue[head++];
    const currLvl = level.get(curr) ?? 0;
    for (const next of adjacency.get(curr) ?? []) {
      const nextLvl = Math.max(level.get(next) ?? 0, currLvl + 1);
      level.set(next, nextLvl);
      const rem = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, rem);
      if (rem === 0) {
        queue.push(next);
      }
    }
  }

  // Any remaining nodes (cycles or disconnected)
  for (const n of nodes) {
    if (!level.has(n.key)) {
      level.set(n.key, 0);
    }
  }

  // Group by column level, sort vertically by original Y coordinate
  const columns = new Map<number, NodeDiff[]>();
  for (const n of nodes) {
    const col = level.get(n.key) ?? 0;
    if (!columns.has(col)) columns.set(col, []);
    columns.get(col)!.push(n);
  }

  const positions = new Map<string, { x: number; y: number }>();
  const colGap = 264;
  const rowGap = 112;

  for (const [col, colNodes] of Array.from(columns.entries()).sort((a, b) => a[0] - b[0])) {
    colNodes.sort((a, b) => (a.position[1] ?? 0) - (b.position[1] ?? 0));
    const totalHeight = (colNodes.length - 1) * rowGap;
    const startY = 220 - totalHeight / 2;
    colNodes.forEach((node, idx) => {
      positions.set(node.key, {
        x: 40 + col * colGap,
        y: Math.round(startY + idx * rowGap),
      });
    });
  }

  return positions;
}
