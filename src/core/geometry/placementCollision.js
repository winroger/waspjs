/** WaspJS — collider choice and read-only blockage test for placement; JS surface semantics. */
import { Collider } from '../collider.js';
import { boundsOverlap, meshBounds } from './collision.js';

/**
 * Collider used for placement checks. An empty simple collider falls back to the
 * display mesh; authored multi-variant colliders stay authoritative.
 * @internal
 * @param {import('../part.js').Part} part
 * @returns {Collider}
 */
export function placementCollider(part) {
  return part.collider && (part.collider.geometry.length || part.collider.multiple)
    ? part.collider
    : new Collider([part.geo]);
}

/**
 * Placement colliders of Parts with their model-space bounds, built on first use and
 * then reused by every check that receives them. A uniform grid over the bounds
 * finds the obstacles near a candidate. Valid only while the Parts and their
 * geometry stay unchanged, such as during one query.
 * @internal
 * @param {import('../part.js').Part[]} parts
 * @returns {PlacementObstacles}
 */
export function placementObstacles(parts) {
  let entries = null;
  let grid = null;
  return {
    get entries() {
      return (entries ??= parts.map(obstacleEntry));
    },
    near(bounds) {
      grid ??= obstacleGrid(this.entries);
      return grid(bounds);
    },
  };
}

/** Cells a box covers, or null when it covers more than the cell limit. */
const maxCells = 64;
function cellRange(bounds, size) {
  const min = [bounds.min.x, bounds.min.y, bounds.min.z].map((value) => Math.floor(value / size));
  const max = [bounds.max.x, bounds.max.y, bounds.max.z].map((value) => Math.floor(value / size));
  const count = (max[0] - min[0] + 1) * (max[1] - min[1] + 1) * (max[2] - min[2] + 1);
  return Number.isFinite(count) && count <= maxCells ? { min, max } : null;
}

/**
 * Grid lookup of the entries whose bounds may overlap a box, in entry order. The
 * cell size is the mean obstacle extent; obstacles or candidates that cover too
 * many cells are compared directly.
 */
function obstacleGrid(entries) {
  const bounded = entries.filter((entry) => entry.bounds);
  const extent = bounded.reduce((sum, { bounds }) => {
    const { x, y, z } = bounds.max.clone().sub(bounds.min);
    return sum + Math.max(x, y, z);
  }, 0);
  const size = bounded.length && extent > 0 ? extent / bounded.length : 0;
  if (!(size > 0) || !Number.isFinite(size)) return () => entries;
  const cells = new Map();
  const unhashed = [];
  entries.forEach((entry, index) => {
    if (!entry.bounds) return;
    const range = cellRange(entry.bounds, size);
    if (!range) {
      unhashed.push(index);
      return;
    }
    for (let x = range.min[0]; x <= range.max[0]; x++)
      for (let y = range.min[1]; y <= range.max[1]; y++)
        for (let z = range.min[2]; z <= range.max[2]; z++) {
          const key = `${x},${y},${z}`;
          const cell = cells.get(key);
          if (cell) cell.push(index);
          else cells.set(key, [index]);
        }
  });
  return (bounds) => {
    const range = cellRange(bounds, size);
    if (!range) return entries;
    const indices = new Set(unhashed);
    for (let x = range.min[0]; x <= range.max[0]; x++)
      for (let y = range.min[1]; y <= range.max[1]; y++)
        for (let z = range.min[2]; z <= range.max[2]; z++)
          for (const index of cells.get(`${x},${y},${z}`) ?? []) indices.add(index);
    return [...indices].sort((a, b) => a - b).map((index) => entries[index]);
  };
}

/**
 * Evaluate all obstacles together, keeping Collider variant semantics.
 * @internal
 * @param {import('../part.js').Part} part
 * @param {import('../part.js').Part[]} others
 * @param {PlacementObstacles} [obstacles] Cached placementObstacles(others)
 * @returns {boolean} True when blocked
 */
export function placementBlocked(part, others, obstacles = placementObstacles(others)) {
  const candidate = obstacleEntry(part);
  return colliderBlocked(candidate, candidate.bounds ? obstacles.near(candidate.bounds) : []);
}

/**
 * Collider variant test against obstacle entries. Obstacles whose bounds do not
 * overlap the candidate's are skipped: no mesh pair between them can pass the strict
 * bounds test of checkMeshesIntersection, so the result equals testing all of them.
 * @internal
 * @param {ObstacleEntry} candidate
 * @param {ObstacleEntry[]} entries
 * @returns {boolean} True when blocked
 */
export function colliderBlocked(candidate, entries) {
  const nearby = candidate.bounds
    ? entries.filter((entry) => entry.bounds && boundsOverlap(candidate.bounds, entry.bounds))
    : [];
  return candidate.collider.checkCollisionsById(
    nearby,
    nearby.map((_, i) => i)
  );
}

/** Placement collider and the union of its mesh bounds; null bounds without a surface. */
function obstacleEntry(part) {
  const collider = placementCollider(part);
  let bounds = null;
  for (const mesh of collider.geometry) {
    const meshBox = meshBounds(mesh);
    if (meshBox) bounds = bounds ? bounds.union(meshBox) : meshBox.clone();
  }
  return { collider, bounds };
}

/** @typedef {{collider: Collider, bounds: import('three').Box3|null}} ObstacleEntry */

/**
 * @typedef {{readonly entries: ObstacleEntry[], near: (bounds: import('three').Box3) => ObstacleEntry[]}} PlacementObstacles
 */
