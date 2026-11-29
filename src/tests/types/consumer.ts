/** WaspJS type checks — a strict TypeScript consumer of the published declarations. */
import * as THREE from 'three';
import {
  Aggregation,
  ModelError,
  Part,
  RuleIndex,
  Visualizer,
  definitionFingerprint,
  setDefinitionFingerprint,
  generateRules,
  importAggregation,
  meshFromData,
  meshToData,
  transformFromData,
  transformToData,
  validateAggregationData,
  validatePlacedState,
} from 'webwaspjs';
import type {
  AggregationData,
  ConnectionContact,
  Diagnostic,
  FragmentInsertion,
  GrowthProgress,
  OpenConnection,
  PartPlacementEntry,
  PlacementData,
  PlacementOption,
  WorkflowResult,
} from 'webwaspjs';

/** Return a successful value or throw with the diagnostics. */
export function unwrap<T>(result: WorkflowResult<T>): T {
  if (result.value === null)
    throw new Error(result.diagnostics.map((item) => `${item.code}: ${item.message}`).join('\n'));
  return result.value;
}

/** Load core data, place, edit, query and save, as an application would. */
export function editProject(json: string): { record: PlacementData; data: AggregationData } {
  const data: unknown = JSON.parse(json);
  const diagnostics: Diagnostic[] = validateAggregationData(data);
  if (diagnostics.some((item) => item.severity === 'error')) throw new Error('invalid data');

  const aggregation: Aggregation = unwrap(importAggregation({ format: 'core', data }));
  aggregation.collisionPolicy = 'off';
  aggregation.collisionPolicy = 'enforce';
  const index: RuleIndex = aggregation.ruleIndex;
  const nextId: number = aggregation.nextId;
  aggregation.nextId = nextId;

  const [basePart] = aggregation.getBaseParts();
  if (!basePart) return { record: aggregation.toPlacementData(), data: aggregation.toData() };
  const startRules = index.rulesFor(basePart.name, 0);
  const hasRule: boolean = index.hasRule(basePart.name, 0, basePart.name, 0);
  if (aggregation.getParts().length === 0) unwrap(aggregation.placeFirstPart(basePart.name));

  const open: OpenConnection[] = aggregation.getOpenConnections();
  const placements: PlacementOption[] = aggregation.getValidPlacementsForPart(basePart.name);
  const option = placements[0];
  if (option) {
    const preview: Part = option.transformedPart;
    const matrix: THREE.Matrix4 = option.transform;
    const placed = aggregation.placePartAtConnection(
      option.parentPartId,
      option.connectionId,
      option.partName,
      option.connectionBId
    );
    if (placed.value) {
      const part: Part = placed.value;
      const parentId: number | string | null = part.parent;
      const slot: number | null = part.connOnParent;
      void [preview.geo.geometry, matrix.elements, parentId, slot, part.children];
    }
  }
  const atParent = aggregation.getValidPlacementsAtParent(basePart.name, 0);
  const atConnection = aggregation.getValidPlacementsAtConnection(basePart.name, 0, 1);
  const forPart = aggregation.getOpenConnectionsForPart(0);

  const delta = new THREE.Matrix4().makeTranslation(10, 0, 0);
  const moved: WorkflowResult<Part[]> = aggregation.transformComponents([0], delta);
  const detached = aggregation.placeDetachedPart(basePart.name, delta);
  if (detached.value) {
    const attached = aggregation.attachComponent(detached.value.id ?? 0, 0, 0, 1);
    void attached.diagnostics;
  }
  const fragment = aggregation.extractFragment([0]);
  if (fragment.value) {
    const inserted: WorkflowResult<FragmentInsertion> = aggregation.insertFragment(
      fragment.value,
      delta
    );
    const newId: number | undefined = inserted.value?.idMap.get(0);
    void newId;
  }
  const entries: PartPlacementEntry[] = [
    { id: 40, name: basePart.name, transform: delta },
    { name: basePart.name, parent: 40, connOnParent: 1, connToParent: 0 },
  ];
  const batch: WorkflowResult<Part[]> = aggregation.placeParts(entries);
  void batch.value?.[1]?.parent;
  aggregation.disconnectPart(1);
  aggregation.removePartOnly(1);
  const removed: Part[] | null = aggregation.removePartFromAggregation(2).value;

  aggregation.setActivePartTypes([basePart.name]);
  const growth: WorkflowResult<GrowthProgress> = aggregation.aggregateRandom(3);
  const added: number = growth.value?.added ?? 0;

  const contacts: ConnectionContact[] = aggregation.getConnectionContacts({
    tolerance: 0.01,
    checkRules: true,
  });
  const free: number[] = aggregation.checkBlockedConnections(basePart, true);
  const report = aggregation.getCollisionReport();
  const blocked: boolean = report[0]?.firstBlocked ?? false;
  const state: Diagnostic[] = validatePlacedState(aggregation);

  const edges = aggregation.graph.getEdges();
  const grouped = aggregation.graph.getEdgesAttributes(false);
  const firstStart: number | string | undefined = edges[0]?.[0];
  const firstConnection: number | undefined = grouped[0]?.[0]?.connStart;

  try {
    aggregation.nextId = -1;
  } catch (error) {
    if (error instanceof ModelError) void [error.code, error.path];
  }

  const record: PlacementData = aggregation.toPlacementData();
  const fingerprint: string = definitionFingerprint(aggregation);
  setDefinitionFingerprint(aggregation, fingerprint);
  if (record.definitions.fingerprint !== fingerprint) throw new Error('fingerprint');
  const reloaded: Aggregation = unwrap(
    importAggregation({ format: 'placement', data: record, definitions: aggregation })
  );
  const direct: Aggregation = Aggregation.fromPlacementData(record, aggregation);
  const light: AggregationData = reloaded.toData(false);

  void [startRules, hasRule, open, atParent, atConnection, forPart, moved, removed, added];
  void [contacts, free, blocked, state, firstStart, firstConnection, direct, light];
  return { record, data: aggregation.toData() };
}

/** Build definitions in code and round-trip transport records. */
export function definitions(mesh: THREE.Mesh): Aggregation {
  const meshData = meshToData(mesh);
  const geometry: THREE.Mesh = meshFromData(meshData);
  const pose: THREE.Matrix4 = transformFromData(transformToData(new THREE.Matrix4()));
  geometry.applyMatrix4(pose);
  const part = new Part('A', geometry, []);
  const rules = unwrap(generateRules({ parts: [part], selfPart: true }));
  return new Aggregation('generated', [part], rules, 1);
}

/** Display a loaded aggregation in a browser container. */
export function display(aggregation: Aggregation, container: HTMLElement): Visualizer {
  const visualizer = new Visualizer(container);
  for (const part of aggregation.getParts()) visualizer.addEntity(part);
  visualizer.addAxesHelper();
  void visualizer.cameraControls.setLookAt(100, 100, 100, 0, 0, 0, false);
  return visualizer;
}
