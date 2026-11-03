/**
 * WaspJS — serialization utilities and JavaScript host adapters.
 *
 * Provenance labels below distinguish:
 * - GH-Wasp utility counterpart: named function in src/wasp/utilities/utilities.py.
 * - JS host-API adapter: replaces a Rhino operation used by the GH core.
 * - JS-specific helper: implementation supplied by WaspJS, not a GH utility port.
 * A counterpart identifies the source of the behavior, not complete parity.
 * GH plane serialization is implemented by Plane.fromData/toData in plane.js;
 * this module is not a complete port of the Python utilities module.
 */
import * as THREE from 'three';
import { Plane } from './plane.js';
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
    if (cached && cached.source === source && cached.position === position
        && cached.positionVersion === positionVersion && cached.index === source.index
        && cached.indexVersion === source.index?.version && cached.matrix.equals(matrix)) return cached;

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
    const result = { source, position, positionVersion,
        index: source.index, indexVersion: source.index?.version,
        matrix: matrix.clone(), geometry, bounds: geometry.boundingBox, tree: null };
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
    if (!placed) throw new Error('Cannot query an empty mesh surface');
    placed.tree ??= new MeshBVH(placed.geometry, { indirect: true });
    const result = placed.tree.closestPointToPoint(point);
    if (!result || !Number.isFinite(result.distance)) throw new Error('Cannot query an invalid mesh surface');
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
 * @param {THREE.Line3|import('../types/index.js').SegmentData} line
 * @returns {boolean}
 * @throws {Error} Endpoints are missing or nonfinite
 */
export function checkMeshLineIntersection(mesh, line) {
    if (!line || ![line.start, line.end].every(point => point
        && ['x', 'y', 'z'].every(axis => Number.isFinite(point[axis])))) {
        throw new Error('Line requires finite start and end points');
    }
    const start = new THREE.Vector3().copy(line.start);
    const direction = new THREE.Vector3().subVectors(line.end, start);
    const length = direction.length();
    if (!Number.isFinite(length)) throw new Error('Line requires finite start and end separation');
    if (length === 0) return false;
    const placed = collisionMesh(mesh);
    if (!placed) return false;
    const ray = new THREE.Ray(start, direction.divideScalar(length));
    const position = placed.geometry.getAttribute('position'), index = placed.geometry.index;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const hit = new THREE.Vector3();
    const count = index ? index.count : position.count;
    // Endpoints are included; absorb only double-arithmetic roundoff, not model tolerance.
    const epsilon = Number.EPSILON * 128 * Math.max(1, length, start.length());
    for (let i = 0; i + 2 < count; i += 3) {
        a.fromBufferAttribute(position, index ? index.getX(i) : i);
        b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1);
        c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2);
        if (ray.intersectTriangle(a, b, c, false, hit)
            && start.distanceTo(hit) <= length + epsilon) return true;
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
    const project = (point, origin) => (point.x - origin.x) * axis.x
        + (point.y - origin.y) * axis.y + (point.z - origin.z) * axis.z;
    function separated(first, second, epsilon) {
        if (axis.lengthSq() === 0) return false;
        axis.normalize();
        const origin = first.a;
        const a = [0, project(first.b, origin), project(first.c, origin)];
        const b = [project(second.a, origin), project(second.b, origin), project(second.c, origin)];
        return Math.max(...a) < Math.min(...b) - epsilon
            || Math.max(...b) < Math.min(...a) - epsilon;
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
        if (a.bounds.max[axis] <= b.bounds.min[axis] || a.bounds.min[axis] >= b.bounds.max[axis]) return false;
    }
    a.tree ??= new MeshBVH(a.geometry, { indirect: true });
    b.tree ??= new MeshBVH(b.geometry, { indirect: true });
    const size = Math.max(1, Math.abs(a.bounds.min.x), Math.abs(a.bounds.min.y), Math.abs(a.bounds.min.z),
        Math.abs(a.bounds.max.x), Math.abs(a.bounds.max.y), Math.abs(a.bounds.max.z),
        Math.abs(b.bounds.min.x), Math.abs(b.bounds.min.y), Math.abs(b.bounds.min.z),
        Math.abs(b.bounds.max.x), Math.abs(b.bounds.max.y), Math.abs(b.bounds.max.z));
    const epsilon = Number.EPSILON * 128 * size;
    return a.tree.bvhcast(b.tree, new THREE.Matrix4(), {
        intersectsTriangles(first, second) {
            first.update();
            second.update();
            if (first.plane.normal.lengthSq() === 0 || second.plane.normal.lengthSq() === 0) return false;
            // Do not count overlapping coplanar surfaces. The distance threshold
            // only absorbs double arithmetic roundoff, not the Rhino doc tolerance.
            if (Math.abs(first.plane.normal.dot(second.plane.normal)) > 1 - 1e-12
                && Math.abs(first.plane.distanceToPoint(second.a)) <= epsilon
                && Math.abs(first.plane.distanceToPoint(second.b)) <= epsilon
                && Math.abs(first.plane.distanceToPoint(second.c)) <= epsilon) return false;
            if (!first.intersectsTriangle(second, null, true)) return false;
            // The dependency can treat a ~zero-length clipped segment as an
            // overlapping interval. Confirm its positive result independently.
            return !trianglesSeparated(first, second, epsilon);
        }
    });
}

/**
 * Convert a mesh to plain vertex/face data with its local placement baked in.
 * Scene-parent transforms are presentation state, not part of the WASP data.
 * GH-Wasp utility counterpart: src/wasp/utilities/utilities.py::mesh_to_data.
 * JS adaptation: bake Three.js local placement because Rhino stores mesh vertices
 * in their placed coordinates; support indexed and non-indexed BufferGeometry.
 * @param {THREE.Mesh} mesh
 * @returns {import('../types/index.js').MeshData}
 */
export function meshToData(mesh) {
  const geom = mesh.geometry;
  const data = { vertices: [], faces: [] };
  // Compose pending TRS without updating/mutating the mesh or its shared geometry.
  // Already placed inline geometry has an identity mesh matrix on import.
  const transform = mesh.matrixAutoUpdate
    ? new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale)
    : mesh.matrix;
  const vertex = new THREE.Vector3();

  if (geom.isBufferGeometry) {
    const pos = geom.getAttribute('position');
    const index = geom.getIndex();
    for (let i = 0; i < pos.count; i++) {
      data.vertices.push(vertex.fromBufferAttribute(pos, i).applyMatrix4(transform).toArray());
    }
    if (index) {
      for (let i = 0; i < index.count; i += 3) {
        data.faces.push([index.getX(i), index.getX(i + 1), index.getX(i + 2)]);
      }
    } else {
      for (let i = 0; i < pos.count; i += 3) {
        data.faces.push([i, i + 1, i + 2]);
      }
    }
    return data;
  }

  // Legacy Geometry path
  geom.vertices.forEach(v => data.vertices.push(vertex.copy(v).applyMatrix4(transform).toArray()));
  geom.faces.forEach(f => {
    const face = [f.a, f.b, f.c];
    if (f.d !== undefined) face.push(f.d);
    data.faces.push(face);
  });
  return data;
}

/**
 * Create a mesh from plain vertex/face data.
 * GH-Wasp utility counterpart: src/wasp/utilities/utilities.py::mesh_from_data.
 * JS adaptation: triangulate quads for BufferGeometry, compute normals and create
 * a default rendering material. Rhino retains mesh quad faces.
 * @param {import('../types/index.js').MeshData} data
 * @returns {THREE.Mesh}
 */
export function meshFromData(data) {
    const geometry = new THREE.BufferGeometry();

    const vertices = [];
    const indices = [];

    data.vertices.forEach(v => {
        vertices.push(v[0], v[1], v[2]);
    });

    data.faces.forEach(f => {
        if (f.length === 3) {
            indices.push(f[0], f[1], f[2]);
        } else if (f.length === 4) {
            indices.push(f[0], f[1], f[2], f[0], f[2], f[3]);
        }
    });
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices);

    geometry.computeVertexNormals();

    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });

    return new THREE.Mesh(geometry, material);
}

/** Internal serialized list/dictionary normalization; preserves legacy empty-list defaults. @internal */
export function aggregationListFromData(value) {
    if (!value) return [];
    if (Array.isArray(value)) return value;
    if (typeof value === 'object') return Object.values(value);
    return [];
}

/** Internal placed-record sequence conversion; no authoring or construction. @internal */
export function aggregationPartsFromData(value, sequence = []) {
    if (!value) return [];
    if (typeof value !== 'object') throw new Error('Invalid aggregated_parts');
    if (Array.isArray(value)) {
        if (!sequence?.length) return value;
        const keyed = Object.fromEntries(value.map(part => [part.id, part]));
        if (Object.keys(keyed).length !== value.length) throw new Error('Duplicate part IDs');
        return aggregationPartsFromData(keyed, sequence);
    }
    if (Array.isArray(sequence) && sequence.length > 0) {
        const keys = sequence.map(String);
        if (new Set(keys).size !== keys.length || keys.length !== Object.keys(value).length
            || keys.some(key => !Object.hasOwn(value, key))) {
            throw new Error('Invalid aggregated_parts_sequence: missing or duplicate part');
        }
        return keys.map(key => value[key]);
    }
    return Object.values(value);
}

/** Serialized aggregation state integrity after reconstruction; not a constructor scan. @internal */
export function assertAggregationState(aggregation) {
    const parts = aggregation.aggregated_parts;
    const byId = new Map();
    for (const part of parts) {
        if (!((typeof part.id === 'number' && Number.isSafeInteger(part.id))
            || (typeof part.id === 'string' && part.id.length > 0)) || byId.has(String(part.id))) {
            throw new Error('Missing, invalid or duplicate part ID');
        }
        byId.set(String(part.id), part);
        if (new Set(part.active_connections).size !== part.active_connections.length
            || part.active_connections.some(i => !Number.isInteger(i) || !part.connections[i])) {
            throw new Error(`Invalid active_connections for ${part.id}`);
        }
    }
    const occupied = new Set();
    const graph = aggregation.graph.graph_dict;
    for (const part of parts) {
        if (!Object.hasOwn(graph, part.id)) throw new Error(`Graph missing part ${part.id}`);
        if (new Set(part.children.map(String)).size !== part.children.length
            || part.children.some(id => byId.get(String(id))?.parent !== part.id)) {
            throw new Error(`Invalid children for ${part.id}`);
        }
        if (part.parent !== null) {
            const parent = byId.get(String(part.parent));
            const edge = graph[part.parent]?.[part.id];
            if (!parent || !parent.children.includes(part.id)
                || !Number.isInteger(part.conn_on_parent) || !parent.connections[part.conn_on_parent]
                || !Number.isInteger(part.conn_to_parent) || !part.connections[part.conn_to_parent]
                || !edge || edge.conn_start !== part.conn_on_parent || edge.conn_end !== part.conn_to_parent) {
                throw new Error(`Invalid parent/connection/graph for ${part.id}`);
            }
            for (const key of [`${part.parent}:${part.conn_on_parent}`, `${part.id}:${part.conn_to_parent}`]) {
                if (occupied.has(key)) throw new Error(`Connection occupied twice: ${key}`);
                occupied.add(key);
            }
        }
    }
    const checked = new Set();
    for (const part of parts) {
        let current = part;
        const path = new Set();
        while (current && !checked.has(current.id)) {
            if (path.has(current.id)) throw new Error('Cyclic part hierarchy');
            path.add(current.id);
            current = current.parent === null ? null : byId.get(String(current.parent));
        }
        for (const id of path) checked.add(id);
    }
    for (const [node, neighbours] of Object.entries(graph)) {
        if (!byId.has(node)) throw new Error(`Graph references unknown part ${node}`);
        for (const edge of Object.values(neighbours)) {
            if (!byId.get(String(edge.end))?.connections[edge.conn_end]
                || !byId.get(String(edge.start))?.connections[edge.conn_start]) {
                throw new Error('Graph references unknown part or connection');
            }
        }
    }
}


/**
 * JS-specific serialized PartCatalog shape check, called by its transport reader.
 * Creation workflow validation lives separately; mutable-stock rules remain model behavior.
 * @internal Not exported at the package root.
 * @param {object} data Transport record
 * @throws {Error} Serialized lists/names or flags are malformed
 */
export function assertPartCatalogData(data) {
    if (!Array.isArray(data?.parts) || !Array.isArray(data.amounts) || data.parts.length !== data.amounts.length
        || Array.from(data.parts).some(name => typeof name !== 'string' || !name.length)
        || new Set(data.parts).size !== data.parts.length) throw new Error('Invalid PartCatalog names or amounts');
    if (typeof data.is_limited !== 'boolean' || typeof data.is_adaptive !== 'boolean') {
        throw new Error('PartCatalog requires boolean is_limited/is_adaptive flags');
    }
}

/**
 * JS-specific scalar-grid data contract, shared by transport and checked workflows.
 * Accepts Vector3 points or serialized XYZ triples and a prepared canonical frame.
 * No authoring names, memory policy or model construction; never called by Field's constructor.
 * @internal Throws with a grid-relative path; not exported at the package root.
 */
export function assertScalarFieldGrid(pts, count, resolution, plane) {
    const fail = (path, message) => { throw Object.assign(new Error(message), { code: 'invalid_grid', path }); };
    if (!Array.isArray(count) || count.length !== 3) fail('count', 'Invalid Field XYZ counts');
    for (let i = 0; i < 3; i++) {
        if (!Number.isSafeInteger(count[i]) || count[i] < 1) fail('count', 'Invalid Field XYZ counts');
    }
    const total = count[0] * count[1] * count[2];
    if (!Number.isSafeInteger(total)) fail('count', 'Invalid Field XYZ counts');
    if (!Number.isFinite(resolution) || resolution <= 0) fail('resolution', 'Field resolution must be positive');
    if (!Array.isArray(pts) || pts.length !== total) fail('pts', 'Field point/count mismatch');
    // Preserve the reader's grid tolerance without overflowing the intermediate scale.
    const tolerance = Math.max(1e-8, resolution * 1e-8 * Math.max(...count));
    if (!Number.isFinite(tolerance)) fail('resolution', 'Field extent must be finite');
    const axes = [plane.xaxis, plane.yaxis, plane.zaxis];
    for (let i = 0; i < total; i++) {
        const point = pts[i];
        if (Array.isArray(point) && point.length !== 3) fail(`pts[${i}]`, 'Invalid Field points');
        const xyz = Array.isArray(point) ? point : [point?.x, point?.y, point?.z];
        if (![xyz[0], xyz[1], xyz[2]].every(Number.isFinite)) fail(`pts[${i}]`, 'Invalid Field points');
        const offsets = [i % count[0], Math.floor(i / count[0]) % count[1], Math.floor(i / (count[0] * count[1]))];
        const expected = ['x', 'y', 'z'].map(key => plane.origin[key]
            + offsets.reduce((sum, n, axis) => sum + n * resolution * axes[axis][key], 0));
        if (!expected.every(Number.isFinite) || Math.hypot(...expected.map((n, axis) => n - xyz[axis])) > tolerance) {
            fail(`pts[${i}]`, 'Field points do not match its regular grid/plane');
        }
    }
}

/**
 * JS-specific serialized Field checks/conversion for Field.fromData.
 * Preserves the scalar transport contract separately from new-authoring policies.
 * @internal No creation budget or reserved-name policy applies to imported records.
 */
export function fieldInputsFromData(data) {
    if (data?.name !== null && (typeof data?.name !== 'string' || !data.name.length)) throw new Error('Field name must be a nonempty string or null');
    if (!Array.isArray(data.pts) || !Array.isArray(data.values) || !Array.isArray(data.boundaries)) throw new Error('Invalid Field points/values/boundaries');
    for (let i = 0; i < data.pts.length; i++) {
        if (!Array.isArray(data.pts[i]) || data.pts[i].length !== 3) throw new Error('Invalid Field points');
    }
    const plane = Plane.fromData(data.plane);
    assertScalarFieldGrid(data.pts, data.count, data.resolution, plane);
    return { pts: data.pts.map(p => new THREE.Vector3(...p)), plane, boundaries: data.boundaries.map(meshFromData) };
}

/**
 * Oriented vertex bounds for prepared meshes, including local placement only.
 * JS host-API adapter: Rhino Box(plane, geometry) in Field.from_boundaries.
 * Open/degenerate triangles are valid bounds; this performs no containment test.
 * @internal Returns frame-coordinate bounds without changing meshes or frame.
 */
export function fieldBoundaryBounds(boundaries, plane) {
    const bounds = new THREE.Box3();
    const point = new THREE.Vector3(), local = new THREE.Vector3();
    for (const mesh of boundaries) {
        const position = mesh.geometry.getAttribute('position');
        const matrix = mesh.matrixAutoUpdate
            ? new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale) : mesh.matrix;
        for (let i = 0; i < position.count; i++) {
            point.fromBufferAttribute(position, i).applyMatrix4(matrix).sub(plane.origin);
            local.set(point.dot(plane.xaxis), point.dot(plane.yaxis), point.dot(plane.zaxis));
            bounds.expandByPoint(local);
        }
    }
    return bounds;
}

/**
 * JS-specific ID transport conversion for Part.fromData's int-or-original convention.
 * Missing values become null; whole integer strings become numbers. Other inputs,
 * including names such as "42-beam", pass through. This does not validate IDs,
 * numeric range or references; those are separate transport/workflow requirements.
 * @internal Not exported from the package root.
 * @param {unknown} value Serialized ID
 * @returns {unknown} Converted ID or the original value
 */
export function idFromData(value) {
    if (value === null || value === undefined || value === '') return null;
    return typeof value === 'string' && /^[+-]?\d+$/.test(value) ? Number(value) : value;
}

/**
 * Convert a Matrix4 to a plain object representation.
 * GH-Wasp utility counterpart: src/wasp/utilities/utilities.py::transform_to_data.
 * JS adaptation: map Three.js column-major storage to the shared M00..M33 fields.
 * @param {THREE.Matrix4} trans
 * @returns {import('../types/index.js').TransformData}
 */
export function transformToData(trans) {
  const e = trans.elements; // column-major
  return {
    M00: e[0], M01: e[4], M02: e[8],  M03: e[12],
    M10: e[1], M11: e[5], M12: e[9],  M13: e[13],
    M20: e[2], M21: e[6], M22: e[10], M23: e[14],
    M30: e[3], M31: e[7], M32: e[11], M33: e[15]
  };
}

/**
 * Rebuild a Matrix4 from plain object data.
 * GH-Wasp utility counterpart: src/wasp/utilities/utilities.py::transform_from_data.
 * JS adaptation: Matrix4.set accepts row-ordered arguments and stores columns.
 * @param {import('../types/index.js').TransformData} data
 * @returns {THREE.Matrix4}
 */
export function transformFromData(data) {
  const m = [
    parseFloat(data.M00), parseFloat(data.M01), parseFloat(data.M02), parseFloat(data.M03),
    parseFloat(data.M10), parseFloat(data.M11), parseFloat(data.M12), parseFloat(data.M13),
    parseFloat(data.M20), parseFloat(data.M21), parseFloat(data.M22), parseFloat(data.M23),
    parseFloat(data.M30), parseFloat(data.M31), parseFloat(data.M32), parseFloat(data.M33)
  ];

  const matrix = new THREE.Matrix4();
  matrix.set(
    m[0], m[1], m[2], m[3],
    m[4], m[5], m[6], m[7],
    m[8], m[9], m[10], m[11],
    m[12], m[13], m[14], m[15]
  );

  return matrix;
}

/**
 * Calculate a transform that orients sourcePlane to targetPlane.
 * JS host-API adapter: Rhino.Geometry.Transform.PlaneToPlane, called directly by
 * src/wasp/core/aggregation.py; no standalone function in GH-Wasp utilities.
 * Computes targetBasis * inverse(sourceBasis); rigid-frame parity is measured in
 * planeCompatibility.test.js, not general affine-transform parity.
 * @param {Plane} sourcePlane
 * @param {Plane} targetPlane
 * @returns {THREE.Matrix4}
 */
export function PlaneToPlane(sourcePlane, targetPlane) {
    const sourceMatrix = new THREE.Matrix4();
    sourceMatrix.makeBasis(
        sourcePlane.xaxis.clone().normalize(),
        sourcePlane.yaxis.clone().normalize(),
        sourcePlane.zaxis.clone().normalize()
    );
    sourceMatrix.setPosition(sourcePlane.origin.clone());

    const targetMatrix = new THREE.Matrix4();
    targetMatrix.makeBasis(
        targetPlane.xaxis.clone().normalize(),
        targetPlane.yaxis.clone().normalize(),
        targetPlane.zaxis.clone().normalize()
    );
    targetMatrix.setPosition(targetPlane.origin.clone());

    const transformMatrix = new THREE.Matrix4();
    transformMatrix.copy(targetMatrix).multiply(sourceMatrix.invert());

    return transformMatrix;
}


// ==================== Internal JS host-API adapters ====================

/** Validate the shared positive-rigid geometry boundary. JS host adapter. @internal */
export function assertPositiveRigidTransform(transform, label = 'Geometry') {
    const e = transform?.elements;
    if (!e || e.length !== 16 || !e.every(Number.isFinite)
        || Math.abs(transform.determinant() - 1) > 1e-5
        || [0, 4, 8].some(i => Math.abs(e[i] ** 2 + e[i + 1] ** 2 + e[i + 2] ** 2 - 1) > 1e-5)
        || [e[3], e[7], e[11], e[15] - 1].some(v => Math.abs(v) > 1e-5)) {
        throw new Error(`${label} currently supports positive rigid transforms only`);
    }
}

/**
 * Transform a typed GH JSON geometry value without changing its source record.
 * JS host-API adapter: Rhino geometry copy/Transform in attributes.py::Attribute.
 * This is not an original Python utility. Static/unknown payloads are not inferred.
 * @internal Not exported from the public package entry point.
 * @param {import('../types/index.js').AttributeValueData} record
 * @param {THREE.Matrix4} transform Positive rigid placement in model units
 * @returns {import('../types/index.js').AttributeValueData}
 */
export function transformAttributeValue(record, transform) {
    if (!record || record.valid !== true || !['Point', 'Line', 'Plane', 'Mesh'].includes(record.type)) {
        throw new Error(`Unsupported transformable attribute value: ${record?.type ?? 'untyped/invalid'}`);
    }
    assertPositiveRigidTransform(transform, 'Attribute geometry');
    const result = globalThis.structuredClone(record);
    const point = values => {
        if (!Array.isArray(values) || values.length !== 3 || !values.every(Number.isFinite)) {
            throw new Error('Invalid attribute point coordinates');
        }
        return new THREE.Vector3(...values).applyMatrix4(transform).toArray();
    };
    if (record.type === 'Point') result.value = point(record.value);
    else if (record.type === 'Line') {
        result.value.from = point(record.value.from);
        result.value.to = point(record.value.to);
    } else if (record.type === 'Plane') {
        const placed = Plane.fromData(record.value).applyMatrix4onPlane(transform).toData();
        result.value = { ...result.value, ...placed };
        if (!Object.hasOwn(record.value, 'zaxis')) delete result.value.zaxis;
    } else {
        if (!Array.isArray(record.value?.vertices) || !Array.isArray(record.value?.faces)) {
            throw new Error('Invalid attribute mesh data');
        }
        result.value.vertices = record.value.vertices.map(point);
    }
    return result;
}

/**
 * Copy a core mesh with independent geometry buffers, preserving local placement.
 * JS host-API adapter: Rhino Mesh.Duplicate used by src/wasp/core/parts.py and
 * colliders.py; there is no corresponding GH-Wasp utility function.
 * Three.js Mesh.clone() alone shares geometry; BufferGeometry.clone() copies its
 * index, attributes and bounds without carrying over a geometry-bound BVH cache.
 * Material objects retain Three.js sharing semantics. Viewer children and custom
 * geometry userData are outside this core geometry-ownership contract.
 * @internal Exported for core-module imports, excluded from the package entry point.
 * @param {THREE.Mesh} mesh
 * @returns {THREE.Mesh}
 */
export function copyMesh(mesh) {
    const copy = mesh.clone();
    copy.geometry = mesh.geometry.clone();
    return copy;
}

/**
 * Compute the area-weighted centroid of a BufferGeometry mesh's triangles.
 * JS host-API adapter: Rhino AreaMassProperties.Compute(mesh).Centroid, used by
 * src/wasp/core/parts.py. This is a centroid calculation, not an AreaMass port.
 * Uses local mesh placement, excluding scene parents, as meshToData does.
 * Areas are measured after placement so nonuniform scale reweights faces.
 * Zero-area meshes return the origin, matching the measured Rhino cases.
 * @internal Not exported from the package entry point.
 * @param {THREE.Mesh} mesh
 * @returns {THREE.Vector3}
 */
export function meshAreaCentroid(mesh) {
    const position = mesh.geometry.getAttribute('position');
    const index = mesh.geometry.getIndex();
    const centroid = new THREE.Vector3();
    if (!position) return centroid;
    const transform = mesh.matrixAutoUpdate
        ? new THREE.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale)
        : mesh.matrix;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const ab = new THREE.Vector3(), ac = new THREE.Vector3();
    const count = index ? index.count : position.count;
    let totalArea = 0;
    for (let i = 0; i + 2 < count; i += 3) {
        a.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(transform);
        b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1).applyMatrix4(transform);
        c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2).applyMatrix4(transform);
        const area = ab.subVectors(b, a).cross(ac.subVectors(c, a)).length();
        centroid.addScaledVector(a, area).addScaledVector(b, area).addScaledVector(c, area);
        totalArea += area;
    }
    // Twice-area weights cancel; each triangle's centroid is (a + b + c) / 3.
    return totalArea > 0 ? centroid.divideScalar(3 * totalArea) : centroid.set(0, 0, 0);
}
