import type { BlockerTreeNode, ChainNode, RootBlocker } from "@pm/core";

export interface GraphNode {
  id: string;
  ticket: ChainNode;
  depth: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
  isRoot: boolean;
  unblocks: number;
  cycle: boolean;
  upstream: string[];
  downstream: string[];
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  cycle: boolean;
  path: string;
}

export interface GraphColumn {
  depth: number;
  label: string;
  count: number;
  x: number;
}

export interface BlockerGraphLayout {
  nodes: GraphNode[];
  edges: GraphEdge[];
  columns: GraphColumn[];
  width: number;
  height: number;
  nodeMap: Map<string, GraphNode>;
}

const NODE_WIDTH = 244;
const NODE_HEIGHT = 76;
const COL_GAP = 84;
const ROW_GAP = 16;
const PAD_X = 20;
const PAD_TOP = 44;
const PAD_BOTTOM = 20;

interface MutableNode {
  id: string;
  ticket: ChainNode;
  depth: number;
  isRoot: boolean;
  unblocks: number;
  cycle: boolean;
  order: number;
}

function walkTree(
  parentId: string,
  parentDepth: number,
  children: BlockerTreeNode[],
  nodes: Map<string, MutableNode>,
  edges: Map<string, { from: string; to: string; cycle: boolean }>,
  counter: { value: number },
) {
  for (const child of children) {
    const id = child.ticket.identifier;
    const edgeKey = `${parentId}->${id}`;
    const existingEdge = edges.get(edgeKey);
    if (!existingEdge) {
      edges.set(edgeKey, { from: parentId, to: id, cycle: Boolean(child.cycle) });
    } else if (child.cycle) {
      existingEdge.cycle = true;
    }

    const nextDepth = parentDepth + 1;
    const existing = nodes.get(id);
    if (!existing) {
      nodes.set(id, {
        id,
        ticket: child.ticket,
        depth: nextDepth,
        isRoot: false,
        unblocks: 0,
        cycle: Boolean(child.cycle),
        order: counter.value++,
      });
    } else {
      if (!child.cycle && nextDepth > existing.depth && !existing.isRoot) {
        existing.depth = nextDepth;
      }
      if (child.cycle) existing.cycle = true;
    }

    if (!child.cycle && child.children.length > 0) {
      walkTree(id, nextDepth, child.children, nodes, edges, counter);
    }
  }
}

export function treeHasAgent(nodes: BlockerTreeNode[], agent: string): boolean {
  for (const node of nodes) {
    const nodeAgent = node.ticket.agent ?? "unassigned";
    if (nodeAgent === agent) return true;
    if (node.children.length > 0 && treeHasAgent(node.children, agent)) return true;
  }
  return false;
}

export function filterRootsByAgent(roots: RootBlocker[], agent: string | null): RootBlocker[] {
  if (!agent) return roots;
  return roots.filter((root) => {
    const rootAgent = root.ticket.agent ?? "unassigned";
    return rootAgent === agent || treeHasAgent(root.tree, agent);
  });
}

function bezierPath(from: GraphNode, to: GraphNode): string {
  const x1 = from.x + from.width;
  const y1 = from.y + from.height / 2;
  const x2 = to.x;
  const y2 = to.y + to.height / 2;
  const dx = Math.max(36, Math.abs(x2 - x1) * 0.48);
  if (x2 >= x1) {
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  }
  // Cycle / back-edge loops cleanly above the nodes
  const loopY = Math.min(y1, y2) - 42;
  return `M ${x1} ${y1} C ${x1 + 48} ${loopY}, ${x2 - 48} ${loopY}, ${x2} ${y2}`;
}

export function buildBlockerGraphLayout(roots: RootBlocker[], maxRoots = 24): BlockerGraphLayout {
  const selectedRoots = roots.slice(0, maxRoots);
  const mutableNodes = new Map<string, MutableNode>();
  const rawEdges = new Map<string, { from: string; to: string; cycle: boolean }>();
  const counter = { value: 0 };

  for (const root of selectedRoots) {
    const id = root.ticket.identifier;
    const existing = mutableNodes.get(id);
    if (!existing) {
      mutableNodes.set(id, {
        id,
        ticket: root.ticket,
        depth: 0,
        isRoot: true,
        unblocks: root.unblocks,
        cycle: false,
        order: counter.value++,
      });
    } else {
      existing.isRoot = true;
      existing.depth = 0;
      existing.unblocks = Math.max(existing.unblocks, root.unblocks);
    }
    walkTree(id, 0, root.tree, mutableNodes, rawEdges, counter);
  }

  const upstreamMap = new Map<string, Set<string>>();
  const downstreamMap = new Map<string, Set<string>>();
  for (const edge of rawEdges.values()) {
    if (!downstreamMap.has(edge.from)) downstreamMap.set(edge.from, new Set());
    downstreamMap.get(edge.from)!.add(edge.to);
    if (!upstreamMap.has(edge.to)) upstreamMap.set(edge.to, new Set());
    upstreamMap.get(edge.to)!.add(edge.from);
  }

  const byDepth = new Map<number, MutableNode[]>();
  let maxDepth = 0;
  for (const node of mutableNodes.values()) {
    maxDepth = Math.max(maxDepth, node.depth);
    const list = byDepth.get(node.depth) ?? [];
    list.push(node);
    byDepth.set(node.depth, list);
  }

  const positionedNodes: GraphNode[] = [];
  const nodeMap = new Map<string, GraphNode>();
  const columns: GraphColumn[] = [];
  let maxRows = 0;

  for (let depth = 0; depth <= maxDepth; depth++) {
    const list = byDepth.get(depth) ?? [];
    if (list.length === 0) continue;
    list.sort((a, b) => {
      if (depth === 0 && b.unblocks !== a.unblocks) return b.unblocks - a.unblocks;
      return a.order - b.order;
    });
    maxRows = Math.max(maxRows, list.length);
    const x = PAD_X + depth * (NODE_WIDTH + COL_GAP);
    const label =
      depth === 0
        ? "Root blockers"
        : depth === maxDepth && maxDepth > 1
          ? "Leaf blocked"
          : `Blocked · hop ${depth}`;
    columns.push({ depth, label, count: list.length, x });

    list.forEach((node, row) => {
      const y = PAD_TOP + row * (NODE_HEIGHT + ROW_GAP);
      const graphNode: GraphNode = {
        id: node.id,
        ticket: node.ticket,
        depth,
        row,
        x,
        y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        isRoot: node.isRoot,
        unblocks: node.unblocks,
        cycle: node.cycle,
        upstream: [...(upstreamMap.get(node.id) ?? [])],
        downstream: [...(downstreamMap.get(node.id) ?? [])],
      };
      positionedNodes.push(graphNode);
      nodeMap.set(node.id, graphNode);
    });
  }

  const edges: GraphEdge[] = [];
  for (const [id, edge] of rawEdges.entries()) {
    const from = nodeMap.get(edge.from);
    const to = nodeMap.get(edge.to);
    if (!from || !to) continue;
    edges.push({
      id,
      from: edge.from,
      to: edge.to,
      cycle: edge.cycle,
      path: bezierPath(from, to),
    });
  }

  const colCount = Math.max(1, columns.length);
  const width = PAD_X * 2 + colCount * NODE_WIDTH + Math.max(0, colCount - 1) * COL_GAP;
  const height =
    maxRows === 0
      ? 160
      : PAD_TOP + maxRows * NODE_HEIGHT + Math.max(0, maxRows - 1) * ROW_GAP + PAD_BOTTOM;

  return { nodes: positionedNodes, edges, columns, width, height, nodeMap };
}

export function collectChainIds(layout: BlockerGraphLayout, startId: string | null): Set<string> {
  const result = new Set<string>();
  if (!startId || !layout.nodeMap.has(startId)) return result;
  result.add(startId);

  const walk = (direction: "upstream" | "downstream") => {
    const queue = [startId];
    const seen = new Set<string>([startId]);
    while (queue.length > 0) {
      const current = queue.shift()!;
      const node = layout.nodeMap.get(current);
      if (!node) continue;
      for (const next of node[direction]) {
        if (seen.has(next)) continue;
        seen.add(next);
        result.add(next);
        queue.push(next);
      }
    }
  };

  walk("upstream");
  walk("downstream");
  return result;
}
