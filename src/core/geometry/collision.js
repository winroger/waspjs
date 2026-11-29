/** WaspJS — model-space collision caches and surface predicates; JS adapters for Rhino Intersection. */
import * as THREE from 'three';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';

import { ModelError } from '../../contracts/results.js';
import { localMatrix } from './meshes.js';

// BVH-accelerated raycasting for Three.js meshes; JS-specific setup.
if (THREE.Mesh.prototype.raycast !== acceleratedRaycast) {
  THREE.Mesh.prototype.raycast = acceleratedRaycast;
}

// Private model-space geometry per mesh. Original attributes, indices and BVH caches
// stay owned by their callers. A new pose or a needsUpdate attribute rebuilds it.
const collisionMeshes = new WeakMap();

/** Model-space geometry, bounds and lazy BVH for a mesh, or null without a surface. */
function collisionMesh(mesh) {
  const source = mesh.geometry;
  const position = source.getAttribute('position');
  if (!position || position.count < 3 || (source.index && source.index.count < 3)) return null;
  const positionVersion = position.version ?? position.data?.version;
  const matrix = localMatrix(mesh);
  const cached = collisionMeshes.get(mesh);
  if (
    cached &&
    cached.source === source &&
    cached.position === position &&
    cached.positionVersion === positionVersion &&
    cached.index === source.index &&
    cached.indexVersion === source.index?.version &&
    cached.matrix.equals(matrix)
  )
    return cached;

  // Use the single-precision representation of GH JSON mesh imports and Three
  // positions. Bake local placement; scene parents are presentation only.
  const geometry = new THREE.BufferGeometry();
  const placed = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3);
  const vertex = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i).applyMatrix4(matrix);
    placed.setXYZ(i, vertex.x, vertex.y, vertex.z);
  }
  geometry.setAttribute('position', placed);
  if (source.index) geometry.setIndex(source.index.clone());
  geometry.computeBoundingBox();
  const result = {
    source,
    position,
    positionVersion,
    index: source.index,
    indexVersion: source.index?.version,
    matrix: matrix.clone(),
    geometry,
    bounds: geometry.boundingBox,
    tree: null,
  };
  collisionMeshes.set(mesh, result);
  return result;
}

/**
 * Model-space bounds of a mesh surface, as the strict bounds test of
 * checkMeshesIntersection uses them, or null when the mesh has no surface.
 * The box is the shared cache entry; callers must not change it.
 * @internal
 * @param {THREE.Mesh} mesh
 * @returns {THREE.Box3|null}
 */
export function meshBounds(mesh) {
  return collisionMesh(mesh)?.bounds ?? null;
}

/**
 * Whether two boxes overlap in strict intervals on every axis, the bounds test of
 * checkMeshesIntersection: touching boxes do not overlap.
 * @internal
 * @param {THREE.Box3} first
 * @param {THREE.Box3} second
 * @returns {boolean}
 */
export function boundsOverlap(first, second) {
  return (
    first.max.x > second.min.x &&
    first.min.x < second.max.x &&
    first.max.y > second.min.y &&
    first.min.y < second.max.y &&
    first.max.z > second.min.z &&
    first.min.z < second.max.z
  );
}

/**
 * JS adapter for Rhino Mesh.ClosestPoint in GH aggregation.py check_blocked_connections.
 * Distance to the surface, not containment, collider overlap or render raycasting.
 * Includes local model placement; scene parents are presentation only. Reuses
 * private BVH data without mutating source buffers, indices or boundsTree.
 * Mark edited position/index attributes needsUpdate before querying again.
 * Compatibility limitation: Float32 mesh coordinates and nondegenerate triangle
 * surfaces; this is not a general Rhino geometry adapter. Empty meshes are rejected
 * rather than reproducing GH's invalid closest-point result as a blocked slot.
 * @internal
 * @param {THREE.Vector3} point Model-coordinate point
 * @param {THREE.Mesh} mesh
 * @returns {number} Closest surface distance
 * @throws {ModelError} The mesh has no queryable surface
 */
export function distanceToMesh(point, mesh) {
  const placed = collisionMesh(mesh);
  if (!placed) throw new ModelError('Cannot query an empty mesh surface');
  placed.tree ??= new MeshBVH(placed.geometry, { indirect: true });
  const result = placed.tree.closestPointToPoint(point);
  if (!result || !Number.isFinite(result.distance))
    throw new ModelError('Cannot query an invalid mesh surface');
  return result.distance;
}

/**
 * Test a finite segment against a mesh surface, including both endpoints/sides.
 * JS adapter for Rhino Intersection.MeshLine, used by GH colliders.py
 * check_intersection_w_line.
 * Uses the shared private model-space geometry; no scene-parent or render state.
 * Coplanar, zero-length and degenerate-triangle cases return false, matching the
 * measured native cases. Float32/boundary limits remain; no volume test is made.
 * @internal
 * @param {THREE.Mesh} mesh
 * @param {THREE.Line3|import('../../types/index.js').SegmentData} line
 * @returns {boolean}
 * @throws {ModelError} Endpoints are missing or non-finite
 */
export function checkMeshLineIntersection(mesh, line) {
  if (
    !line ||
    ![line.start, line.end].every(
      (point) => point && ['x', 'y', 'z'].every((axis) => Number.isFinite(point[axis]))
    )
  ) {
    throw new ModelError('Line requires finite start and end points');
  }
  const start = new THREE.Vector3().copy(line.start);
  const direction = new THREE.Vector3().subVectors(line.end, start);
  const length = direction.length();
  if (!Number.isFinite(length))
    throw new ModelError('Line requires finite start and end separation');
  if (length === 0) return false;
  const placed = collisionMesh(mesh);
  if (!placed) return false;
  const ray = new THREE.Ray(start, direction.divideScalar(length));
  const position = placed.geometry.getAttribute('position');
  const index = placed.geometry.index;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const hit = new THREE.Vector3();
  const count = index ? index.count : position.count;
  // Endpoints are included; absorb only double-arithmetic roundoff, not model tolerance.
  const epsilon = Number.EPSILON * 128 * Math.max(1, length, start.length());
  for (let i = 0; i + 2 < count; i += 3) {
    a.fromBufferAttribute(position, index ? index.getX(i) : i);
    b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1);
    c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2);
    if (ray.intersectTriangle(a, b, c, false, hit) && start.distanceTo(hit) <= length + epsilon)
      return true;
  }
  return false;
}

/**
 * Guard for disjoint triangles misreported by the BVH segment test.
 * Face normals and edge-cross-edge axes separate noncoplanar triangles even
 * when plane clipping degenerates to a point. Projections use a shared nearby
 * origin to avoid subtracting large, nearly equal world-coordinate intervals.
 */
const trianglesSeparated = (() => {
  const firstEdges = Array.from({ length: 3 }, () => new THREE.Vector3());
  const secondEdges = Array.from({ length: 3 }, () => new THREE.Vector3());
  const axis = new THREE.Vector3();
  const project = (point, origin) =>
    (point.x - origin.x) * axis.x + (point.y - origin.y) * axis.y + (point.z - origin.z) * axis.z;
  function separated(first, second, epsilon) {
    if (axis.lengthSq() === 0) return false;
    axis.normalize();
    const origin = first.a;
    const firstInterval = [0, project(first.b, origin), project(first.c, origin)];
    const secondInterval = [
      project(second.a, origin),
      project(second.b, origin),
      project(second.c, origin),
    ];
    return (
      Math.max(...firstInterval) < Math.min(...secondInterval) - epsilon ||
      Math.max(...secondInterval) < Math.min(...firstInterval) - epsilon
    );
  }
  return (first, second, epsilon) => {
    axis.copy(first.plane.normal);
    if (separated(first, second, epsilon)) return true;
    axis.copy(second.plane.normal);
    if (separated(first, second, epsilon)) return true;
    for (let i = 0; i < 3; i++) {
      firstEdges[i].subVectors(first.points[(i + 1) % 3], first.points[i]);
      secondEdges[i].subVectors(second.points[(i + 1) % 3], second.points[i]);
    }
    for (const firstEdge of firstEdges) {
      for (const secondEdge of secondEdges) {
        axis.crossVectors(firstEdge, secondEdge);
        if (separated(first, second, epsilon)) return true;
      }
    }
    return false;
  };
})();

/**
 * Test mesh surfaces in model coordinates without changing either source mesh.
 * JS adapter for Rhino Intersection.MeshMeshFast, used by GH colliders.py,
 * implemented with three-mesh-bvh.
 * Local placement is included; scene-parent transforms and render groups are not.
 * Strict bounds and omission of coplanar/degenerate triangle pairs reproduce the
 * measured GH cases. This is not a volume-containment or general contact test.
 * Compatibility limitation: single-precision boundary cases can differ from
 * first/repeated Rhino queries; a native coplanar asymmetry is deliberately not
 * reproduced.
 * Mark edited position/index attributes needsUpdate before querying again.
 * @param {THREE.Mesh} mesh1
 * @param {THREE.Mesh} mesh2
 * @returns {boolean}
 */
export function checkMeshesIntersection(mesh1, mesh2) {
  const firstPlaced = collisionMesh(mesh1);
  const secondPlaced = collisionMesh(mesh2);
  if (!firstPlaced || !secondPlaced) return false;
  // GH's measured endpoint contacts do not overlap strict bounding intervals.
  if (!boundsOverlap(firstPlaced.bounds, secondPlaced.bounds)) return false;
  firstPlaced.tree ??= new MeshBVH(firstPlaced.geometry, { indirect: true });
  secondPlaced.tree ??= new MeshBVH(secondPlaced.geometry, { indirect: true });
  const corners = [
    firstPlaced.bounds.min,
    firstPlaced.bounds.max,
    secondPlaced.bounds.min,
    secondPlaced.bounds.max,
  ];
  const size = Math.max(1, ...corners.flatMap((corner) => corner.toArray().map(Math.abs)));
  const epsilon = Number.EPSILON * 128 * size;
  return firstPlaced.tree.bvhcast(secondPlaced.tree, new THREE.Matrix4(), {
    intersectsTriangles(first, second) {
      first.update();
      second.update();
      if (first.plane.normal.lengthSq() === 0 || second.plane.normal.lengthSq() === 0) return false;
      // Do not count overlapping coplanar surfaces. The distance threshold
      // only absorbs double arithmetic roundoff, not the Rhino doc tolerance.
      if (
        Math.abs(first.plane.normal.dot(second.plane.normal)) > 1 - 1e-12 &&
        Math.abs(first.plane.distanceToPoint(second.a)) <= epsilon &&
        Math.abs(first.plane.distanceToPoint(second.b)) <= epsilon &&
        Math.abs(first.plane.distanceToPoint(second.c)) <= epsilon
      )
        return false;
      if (!first.intersectsTriangle(second, null, true)) return false;
      // The dependency can treat a ~zero-length clipped segment as an
      // overlapping interval. Confirm its positive result independently.
      return !trianglesSeparated(first, second, epsilon);
    },
  });
}
