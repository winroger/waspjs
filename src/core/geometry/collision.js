/** WaspJS — Private model-space collision caches and surface predicates; JS Rhino host adapters. */
import { ModelError } from '../../contracts/results.js';

import * as THREE from 'three';

import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';

// JS-specific setup for Three.js raycasting; no GH-Wasp utility counterpart.
if (THREE.Mesh.prototype.raycast !== acceleratedRaycast) {
  THREE.Mesh.prototype.raycast = acceleratedRaycast;
}

// JS host-API adapter cache. Original attributes, indices and BVH caches stay owned
// by their callers. A new pose or a needsUpdate attribute rebuilds this CPU cache.
const collisionMeshes = new WeakMap();

/** JS host-API adapter: private model-space geometry/cache, not a GH utility. @internal */
function collisionMesh(mesh) {
  const source = mesh.geometry;
  const position = source.getAttribute('position');
  if (!position || position.count < 3 || (source.index && source.index.count < 3)) return null;
  const positionVersion = position.version ?? position.data?.version;
  const matrix = mesh.matrixAutoUpdate
    ? new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale)
    : mesh.matrix;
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
 * JS host-API adapter: Rhino Mesh.ClosestPoint in
 * src/wasp/core/aggregation.py::check_blocked_connections.
 * Distance to the surface, not containment, collider overlap or render raycasting.
 * Includes local model placement; scene parents are presentation only. Reuses
 * private BVH data without mutating source buffers, indices or boundsTree.
 * Mark edited position/index attributes needsUpdate before querying again.
 * Compatibility limitation: Float32 mesh coordinates and nondegenerate triangle
 * surfaces; this is not a general Rhino geometry adapter. Empty meshes are rejected
 * rather than reproducing GH's invalid closest-point result as a blocked slot.
 * @internal Not exported from the package entry point.
 * @param {THREE.Vector3} point Model-coordinate point
 * @param {THREE.Mesh} mesh
 * @returns {number} Closest surface distance
 * @throws {Error} The mesh has no queryable surface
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
 * JS host-API adapter: Rhino Intersection.MeshLine, used by
 * src/wasp/core/colliders.py::check_intersection_w_line.
 * Uses the shared private model-space geometry; no scene-parent or render state.
 * Coplanar, zero-length and degenerate-triangle cases return false, matching the
 * measured native cases. Float32/boundary limits remain; no volume test is made.
 * @internal Not exported from the package entry point.
 * @param {THREE.Mesh} mesh
 * @param {THREE.Line3|import('../../types/index.js').SegmentData} line
 * @returns {boolean}
 * @throws {Error} Endpoints are missing or nonfinite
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
  const position = placed.geometry.getAttribute('position'),
    index = placed.geometry.index;
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    c = new THREE.Vector3();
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
 * JS-specific guard for disjoint triangles misreported by the BVH segment test.
 * Face normals and edge-cross-edge axes separate noncoplanar triangles even
 * when plane clipping degenerates to a point. Projections use a shared nearby
 * origin to avoid subtracting large, nearly equal world-coordinate intervals.
 * @internal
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
    const a = [0, project(first.b, origin), project(first.c, origin)];
    const b = [project(second.a, origin), project(second.b, origin), project(second.c, origin)];
    return Math.max(...a) < Math.min(...b) - epsilon || Math.max(...b) < Math.min(...a) - epsilon;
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
    for (const a of firstEdges) {
      for (const b of secondEdges) {
        axis.crossVectors(a, b);
        if (separated(first, second, epsilon)) return true;
      }
    }
    return false;
  };
})();

/**
 * Test mesh surfaces in model coordinates without changing either source mesh.
 * JS host-API adapter: Rhino Intersection.MeshMeshFast used by
 * src/wasp/core/colliders.py, implemented with the installed three-mesh-bvh.
 * Local placement is included; scene-parent transforms and render groups are not.
 * Strict bounds and omission of coplanar/degenerate triangle pairs reproduce the
 * measured GH cases. This is not a volume-containment or general contact test.
 * Compatibility limitation: single-precision boundary cases can differ from
 * first/repeated Rhino queries; a native coplanar asymmetry is deliberately not
 * reproduced. See collider.test.js for the measured cases and differences.
 * Mark edited position/index attributes needsUpdate before querying again.
 * @param {THREE.Mesh} mesh1
 * @param {THREE.Mesh} mesh2
 * @returns {boolean}
 */
export function checkMeshesIntersection(mesh1, mesh2) {
  const a = collisionMesh(mesh1);
  const b = collisionMesh(mesh2);
  if (!a || !b) return false;
  // GH's measured endpoint contacts do not overlap strict bounding intervals.
  for (const axis of ['x', 'y', 'z']) {
    if (a.bounds.max[axis] <= b.bounds.min[axis] || a.bounds.min[axis] >= b.bounds.max[axis])
      return false;
  }
  a.tree ??= new MeshBVH(a.geometry, { indirect: true });
  b.tree ??= new MeshBVH(b.geometry, { indirect: true });
  const size = Math.max(
    1,
    Math.abs(a.bounds.min.x),
    Math.abs(a.bounds.min.y),
    Math.abs(a.bounds.min.z),
    Math.abs(a.bounds.max.x),
    Math.abs(a.bounds.max.y),
    Math.abs(a.bounds.max.z),
    Math.abs(b.bounds.min.x),
    Math.abs(b.bounds.min.y),
    Math.abs(b.bounds.min.z),
    Math.abs(b.bounds.max.x),
    Math.abs(b.bounds.max.y),
    Math.abs(b.bounds.max.z)
  );
  const epsilon = Number.EPSILON * 128 * size;
  return a.tree.bvhcast(b.tree, new THREE.Matrix4(), {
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
