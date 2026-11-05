/**
 * WaspJS — reconstruct compact aggregation data with external base parts.
 * GH-Wasp component counterpart: src/ghComp/Wasp_Load Aggregation from File.py::main.
 * File access and Grasshopper UI are supplied by the caller. No DisCo support.
 */
import { ModelError } from '../contracts/results.js';

import { Aggregation } from '../core/aggregation.js';
import { AdvancedPart } from '../core/part.js';
import { transformFromData } from '../core/transport/matrixData.js';
import { assertPositiveRigidTransform, relativeTransform } from '../core/geometry/transforms.js';
import { validateAggregationImport } from '../validation/imports.js';
import { hasErrors, inputDiagnostic } from '../validation/common.js';

/**
 * Rebuild the compact Save/Load format, retaining IDs without renumbering.
 * GH-Wasp difference: recover unique parent/child connection IDs from frames,
 * allowing validated graph reconstruction and subsequent JS placement.
 * Compact data has no rules, RNG cursor or graph; pass rules separately.
 * @param {import('../types/index.js').AggregationFileData} data
 * @param {import('../core/part.js').Part[]} baseParts
 * @param {import('../core/rule.js').Rule[]} rules
 * @param {number|null} [seed=null]
 * @param {number} [tolerance=0.002] Model units, for matching connection origins.
 * @returns {import('../types/index.js').WorkflowResult<import('../core/aggregation.js').Aggregation>} Checked result; expected failures return null with diagnostics.
 */
export function loadAggregation(data, baseParts, rules, seed = null, tolerance = 0.002) {
  const diagnostics = validateAggregationImport({
    format: 'compact',
    data,
    baseParts,
    rules,
    seed,
    tolerance,
  });
  if (hasErrors(diagnostics)) return { value: null, diagnostics };
  try {
    const byName = new Map(baseParts.map((part) => [part.name, part]));
    // Compact IDs keep empty strings unchanged; Part.fromData's missing-ID coercion differs.
    const idOf = (value) =>
      typeof value === 'string' && /^[+-]?\d+$/.test(value) ? Number(value) : value;
    // GH compact loading sorts numeric IDs. String IDs are a JS-only extension.
    const entries = Object.entries(data.parts).sort(([a], [b]) => {
      const first = idOf(a),
        second = idOf(b);
      if (typeof first === 'number' && typeof second === 'number') return first - second;
      if (typeof first === 'number') return -1;
      if (typeof second === 'number') return 1;
      return a.localeCompare(b);
    });
    const parts = entries.map(([id, raw]) => {
      const base = byName.get(raw.name);
      if (!base) throw new ModelError(`Missing base part for ${raw.name}`);
      if (base instanceof AdvancedPart)
        throw new ModelError(
          'AdvancedPart compact loading is not implemented; use full/light core data'
        );
      if (raw.is_constrained) throw new ModelError('Constrained compact parts are not implemented');
      const transform = transformFromData(raw.transform);
      // Compatibility limitation: reflected/scaled compact reconstruction is
      // outside the measured rigid-frame contract; do not guess its normals.
      assertPositiveRigidTransform(transform, 'Compact load');
      const part = base.transform(relativeTransform(transform, base.transformation));
      // Keep the saved cumulative matrix, not an extra multiplication/roundoff cycle.
      part.transformation.copy(transform);
      part.id = idOf(id);
      part.parent = idOf(raw.parent ?? null);
      part.children = (raw.children ?? []).map(idOf);
      if (!Array.isArray(raw.active_connections))
        throw new ModelError('Missing compact active_connections');
      part.activeConnections = [...raw.active_connections];
      return part;
    });
    const byId = new Map(parts.map((part) => [String(part.id), part]));
    if (byId.size !== parts.length) throw new ModelError('Duplicate compact part IDs');
    for (const part of parts) {
      if (part.parent === null) continue;
      const parent = byId.get(String(part.parent));
      if (!parent) throw new ModelError(`Missing parent for ${part.id}`);
      const matches = [];
      for (const [i, target] of parent.connections.entries()) {
        for (const [j, source] of part.connections.entries()) {
          if (
            target.plane.origin.distanceTo(source.flipPlane.origin) < tolerance &&
            target.plane.xAxis.distanceTo(source.flipPlane.xAxis) < 1e-5 &&
            target.plane.yAxis.distanceTo(source.flipPlane.yAxis) < 1e-5
          )
            matches.push([i, j]);
        }
      }
      if (matches.length !== 1)
        throw new ModelError(`Compact connection for ${part.id} is missing or ambiguous`);
      [part.connOnParent, part.connToParent] = matches[0];
    }
    const definition = new Aggregation(data.aggregation_name, baseParts, rules, seed).toData();
    definition.aggregated_parts = Object.fromEntries(parts.map((part) => [part.id, part.toData()]));
    definition.aggregated_parts_sequence = parts.map((part) => part.id);
    return { value: Aggregation.fromData(definition), diagnostics };
  } catch (error) {
    inputDiagnostic(diagnostics, error);
    return { value: null, diagnostics };
  }
}
