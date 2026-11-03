/**
 * WaspJS — explicit producer-batch checks composed from creation validators.
 * JS-specific workflow; GH component/session state and application manifests are excluded.
 */
import { Part, AdvancedPart } from '../core/part.js';
import { PartCatalog } from '../core/partCatalog.js';
import { Rule } from '../core/rule.js';
import { validatePartCreation, validateCreatedPart } from './parts.js';
import { validateAdvancedPartCreation } from './advancedParts.js';
import { validateRuleCreation } from './rules.js';
import { validateCatalogCreation } from './catalogs.js';
import { validateRuntimeField, validateFieldBudget } from './fields.js';
import {
  appendDiagnostics,
  hasErrors,
  inputDiagnostic,
  issue,
  validateJson,
  validateName,
} from './common.js';

/** @internal Creation-option paths are mapped to the runtime model properties being inspected. */
function runtimePartDiagnostics(items) {
  const names = {
    geometry: 'geo',
    additionalCollider: 'additionalCollider',
    subParts: 'subParts',
    adjacencyConstraints: 'adjacencyConstraints',
    orientationConstraints: 'orientationConstraints',
  };
  return items.map((d) => ({
    ...d,
    path: d.path
      .replace(/^[^.[]+/, (key) => names[key] ?? key)
      .replace(/\.flip_plane(?=\.|$)/g, '.flipPlane')
      .replace(/\.plane(?=\.|$)/g, '.plane'),
  }));
}

/** @internal A batch name must resolve exactly once; keep diagnostics at the actual occurrence. */
export function validateUniqueNames(items, path, diagnostics) {
  const seen = new Set();
  items.forEach((item, i) => {
    if (typeof item?.name !== 'string') return;
    if (seen.has(item.name))
      issue(
        diagnostics,
        'duplicate_name',
        `${path}[${i}].name`,
        'Name must be unique within this collection'
      );
    seen.add(item.name);
  });
}

/** @internal No assembly/display-buffer copies or owner assignment; Attribute checks retain their existing preparation. */
export function validateDatasetInputs({
  parts,
  rules,
  fields,
  catalog,
  mode,
  tolerance,
  maxFieldSamples,
}) {
  const diagnostics = [];
  if (mode !== 0 && mode !== 1)
    issue(diagnostics, 'unsupported_mode', 'mode', 'Only modes 0 and 1 are supported');
  if (!Number.isFinite(tolerance) || tolerance <= 0)
    issue(
      diagnostics,
      'invalid_tolerance',
      'tolerance',
      'Expected positive finite model-unit tolerance'
    );
  const budget = [];
  validateFieldBudget([1, 1, 1], maxFieldSamples, budget);
  appendDiagnostics(
    diagnostics,
    budget.map((d) => ({ ...d, path: '' })),
    'maxFieldSamples'
  );
  if (!Array.isArray(parts) || !parts.length)
    issue(diagnostics, 'invalid_parts', 'parts', 'Provide at least one runtime base Part');
  if (!Array.isArray(rules)) issue(diagnostics, 'invalid_rules', 'rules', 'Expected runtime Rules');
  if (!Array.isArray(fields))
    issue(diagnostics, 'invalid_fields', 'fields', 'Expected runtime scalar Fields');
  if (Array.isArray(parts)) {
    validateUniqueNames(parts, 'parts', diagnostics);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i],
        path = `parts[${i}]`;
      if (!(part instanceof Part)) {
        issue(diagnostics, 'invalid_part', path, 'Expected a runtime Part or AdvancedPart');
        continue;
      }
      try {
        const checked = validatePartCreation({
          name: part.name,
          geometry: part.geo,
          connections: part.connections,
          collider: part.collider,
          attributes: part.attributes,
          tolerance,
        });
        appendDiagnostics(diagnostics, runtimePartDiagnostics(checked.diagnostics), path);
        if (!hasErrors(checked.diagnostics))
          appendDiagnostics(
            diagnostics,
            runtimePartDiagnostics(validateCreatedPart(part, tolerance)),
            path
          );
        if (Array.isArray(part.connections))
          part.connections.forEach((c, j) => {
            if (c?.id !== j || c?.part !== part.name)
              issue(
                diagnostics,
                'invalid_connection_owner',
                `${path}.connections[${j}]`,
                'Use sequential IDs and the owning Part name'
              );
          });
        if (part instanceof AdvancedPart) {
          appendDiagnostics(
            diagnostics,
            runtimePartDiagnostics(
              validateAdvancedPartCreation({
                additionalCollider: part.additionalCollider,
                field: part.field,
                supports: part.supports,
                subParts: part.subParts,
                adjacencyConstraints: part.adjacencyConstraints,
                orientationConstraints: part.orientationConstraints,
              })
            ),
            path
          );
          if (part.hierarchyLevel !== 0)
            issue(
              diagnostics,
              'unsupported_hierarchy',
              `${path}.hierarchyLevel`,
              'Only hierarchy level zero is supported'
            );
          validateJson(part._extraData, `${path}._extraData`, diagnostics);
        }
        if (
          part.field != null &&
          (typeof part.field !== 'string' ||
            !Array.isArray(fields) ||
            !fields.some((f) => f?.name === part.field))
        )
          issue(
            diagnostics,
            'unknown_field',
            `${path}.field`,
            'Part channel must reference a supplied named Field'
          );
      } catch (error) {
        inputDiagnostic(diagnostics, error, path);
      }
    }
  }
  if (Array.isArray(rules)) {
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (!(rule instanceof Rule))
        issue(diagnostics, 'invalid_rule', `rules[${i}]`, 'Expected a runtime Rule');
      else appendDiagnostics(diagnostics, validateRuleCreation({ ...rule, parts }), `rules[${i}]`);
    }
  }
  if (Array.isArray(fields)) {
    validateUniqueNames(fields, 'fields', diagnostics);
    for (let i = 0; i < fields.length; i++) {
      validateName(fields[i]?.name, `fields[${i}].name`, diagnostics);
      if (!hasErrors(budget)) {
        const checked = validateRuntimeField(fields[i], `fields[${i}]`, maxFieldSamples);
        diagnostics.push(...checked);
        if (!hasErrors(checked) && fields[i].vals.length === 0)
          issue(
            diagnostics,
            'unpopulated_field',
            `fields[${i}].vals`,
            'Empty grid can be exported but cannot drive growth',
            'warning'
          );
      }
    }
    if (fields.length && mode !== 0)
      issue(diagnostics, 'unsupported_field_mode', 'mode', 'Scalar Fields require mode 0');
    if (fields.length && catalog != null)
      issue(
        diagnostics,
        'unsupported_field_catalog',
        'catalog',
        'Fields with inventory are not implemented'
      );
  }
  if (catalog != null) {
    if (!(catalog instanceof PartCatalog))
      issue(diagnostics, 'invalid_catalog', 'catalog', 'Expected a runtime PartCatalog or null');
    else {
      if (mode !== 0)
        issue(diagnostics, 'unsupported_catalog_mode', 'mode', 'Inventory requires mode 0');
      try {
        // Live stock is authoritative; the original amounts list can be stale after growth.
        const names = catalog.parts;
        const amounts = Array.isArray(names)
          ? names.map((name) => catalog.dict?.[name])
          : undefined;
        const checked = validateCatalogCreation(
          Array.isArray(names) ? names.map((name) => ({ name })) : names,
          amounts,
          catalog.isLimited,
          catalog.isAdaptive
        );
        appendDiagnostics(
          diagnostics,
          checked.map((d) => ({ ...d, path: d.path === 'amounts' ? 'dict' : d.path })),
          'catalog'
        );
        validateJson(catalog._extraData, 'catalog._extraData', diagnostics);
        if (Array.isArray(names) && Array.isArray(parts))
          names.forEach((name, i) => {
            if (parts.filter((p) => p?.name === name).length !== 1)
              issue(
                diagnostics,
                'unknown_part',
                `catalog.parts[${i}]`,
                'Inventory entry must resolve to one base Part'
              );
          });
      } catch (error) {
        inputDiagnostic(diagnostics, error, 'catalog');
      }
    }
  }
  return diagnostics;
}
