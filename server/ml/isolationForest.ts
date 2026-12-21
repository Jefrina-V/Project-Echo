/**
 * Real Isolation Forest implementation in TypeScript for unsupervised anomaly detection.
 * Based on Liu, Ting, and Zhou (2008): s(x, n) = 2^(-E(h(x)) / c(n)).
 */

interface IsolationNode {
  size: number;
  splitFeature?: number;
  splitValue?: number;
  left?: IsolationNode;
  right?: IsolationNode;
}

function harmonicNumber(n: number): number {
  if (n <= 1) return 0;
  return Math.log(n) + 0.5772156649;
}

function averagePathLength(n: number): number {
  if (n <= 1) return 0;
  if (n === 2) return 1;
  return 2 * harmonicNumber(n - 1) - (2 * (n - 1)) / n;
}

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildTree(
  points: number[][],
  height: number,
  maxHeight: number,
  rng: () => number
): IsolationNode {
  const n = points.length;
  if (height >= maxHeight || n <= 1) {
    return { size: n };
  }
  const dims = points[0].length;
  const feature = Math.floor(rng() * dims);

  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < n; i++) {
    const v = points[i][feature];
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal) || minVal === maxVal) {
    return { size: n };
  }

  const splitValue = minVal + rng() * (maxVal - minVal);
  const leftPts: number[][] = [];
  const rightPts: number[][] = [];
  for (let i = 0; i < n; i++) {
    if (points[i][feature] < splitValue) {
      leftPts.push(points[i]);
    } else {
      rightPts.push(points[i]);
    }
  }
  if (leftPts.length === 0 || rightPts.length === 0) {
    return { size: n };
  }

  return {
    size: n,
    splitFeature: feature,
    splitValue,
    left: buildTree(leftPts, height + 1, maxHeight, rng),
    right: buildTree(rightPts, height + 1, maxHeight, rng),
  };
}

function pathLength(point: number[], node: IsolationNode, currentHeight: number): number {
  if (node.splitFeature === undefined || node.splitValue === undefined || !node.left || !node.right) {
    return currentHeight + averagePathLength(node.size);
  }
  if (point[node.splitFeature] < node.splitValue) {
    return pathLength(point, node.left, currentHeight + 1);
  }
  return pathLength(point, node.right, currentHeight + 1);
}

export class IsolationForest {
  private trees: IsolationNode[] = [];
  private sampleSize: number;
  private numTrees: number;

  constructor(numTrees = 64, sampleSize = 64) {
    this.numTrees = numTrees;
    this.sampleSize = sampleSize;
  }

  fit(data: number[][], seed = 42): void {
    this.trees = [];
    if (data.length === 0) return;
    const rng = seededRandom(seed);
    const effectiveSample = Math.min(this.sampleSize, data.length);
    const maxHeight = Math.max(1, Math.ceil(Math.log2(Math.max(2, effectiveSample))));

    for (let t = 0; t < this.numTrees; t++) {
      const subset: number[][] = [];
      for (let i = 0; i < effectiveSample; i++) {
        subset.push(data[Math.floor(rng() * data.length)]);
      }
      this.trees.push(buildTree(subset, 0, maxHeight, rng));
    }
    this.sampleSize = effectiveSample;
  }

  score(point: number[]): number {
    if (this.trees.length === 0) return 0;
    let total = 0;
    for (const tree of this.trees) {
      total += pathLength(point, tree, 0);
    }
    const meanPath = total / this.trees.length;
    const c = averagePathLength(this.sampleSize);
    if (c <= 0) return 0;
    const raw = Math.pow(2, -meanPath / c);
    return Number(Math.min(1, Math.max(0, raw)).toFixed(4));
  }

  scoreAll(data: number[][]): number[] {
    return data.map((pt) => this.score(pt));
  }
}

export function normalizeFeatures(rows: number[][]): number[][] {
  if (rows.length === 0) return [];
  const dims = rows[0].length;
  const means = new Array<number>(dims).fill(0);
  const stds = new Array<number>(dims).fill(0);

  for (const row of rows) {
    for (let d = 0; d < dims; d++) means[d] += row[d];
  }
  for (let d = 0; d < dims; d++) means[d] /= rows.length;

  for (const row of rows) {
    for (let d = 0; d < dims; d++) {
      const diff = row[d] - means[d];
      stds[d] += diff * diff;
    }
  }
  for (let d = 0; d < dims; d++) {
    stds[d] = Math.sqrt(stds[d] / rows.length) || 1;
  }

  return rows.map((row) => row.map((v, d) => (v - means[d]) / stds[d]));
}
