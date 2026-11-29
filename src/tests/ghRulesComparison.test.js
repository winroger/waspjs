/** WaspJS tests — Rules, the Rules Generator and forced placements against GH-Wasp. */
import { describe, expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import process from 'node:process';
import { Aggregation, Rule, generateRules, meshToData, transformToData } from '../index.js';
import corpus from './fixtures/gh-rules-cases.json';
import reference from './fixtures/gh-rules-reference.json';
import { clone, expectNumeric, sortFaces } from './helpers/data.js';
import { boxPart, corpusParts, corpusRules } from './helpers/parts.js';

const expected = sortFaces(reference.observations);
const generatorParts = corpus.generator_parts.map((part) => ({
  name: part.name,
  connections: part.types.map((type, id) => ({ type, id })),
}));

/** Replay a captured positional GH component call (selfPart, selfConnection, useTypes, grammar). */
function generatorRules(componentInputs = []) {
  const [selfPart, selfConnection, useTypes, grammar] = componentInputs;
  return generateRules({ parts: generatorParts, selfPart, selfConnection, useTypes, grammar })
    .value;
}

const constructedRule = (raw) =>
  new Rule(raw.part1, Number(raw.conn1), raw.part2, Number(raw.conn2), raw.active);

function seeded(rules = corpusRules()) {
  const aggregation = new Aggregation('rules', corpusParts(), rules, 42);
  aggregation.placeFirstPart('A');
  return aggregation;
}

function snapshot(part) {
  return {
    name: part.name,
    id: part.id,
    parent: part.parent,
    children: [...part.children],
    conn_on_parent: part.connOnParent,
    conn_to_parent: part.connToParent,
    active_connections: [...part.activeConnections],
    matrix: transformToData(part.transformation),
    geometry: meshToData(part.geo),
    collider: part.collider.geometry.map(meshToData),
    connections: part.connections.map((connection) => ({
      plane: connection.plane.toData(),
      flip: connection.flipPlane.toData(),
      part: connection.part,
      id: connection.id,
      type: connection.type,
      rules: connection.rulesTable.map((rule) => rule.toData()),
      active_rules: [...connection.activeRules],
    })),
  };
}

const state = (aggregation) => sortFaces(aggregation.aggregatedParts.map(snapshot));
const candidates = (aggregation) =>
  sortFaces(
    corpus.parts.flatMap((part) =>
      aggregation.getValidPlacementsAtConnection(part.name, 0, 0).map((item) => ({
        name: part.name,
        matrix: transformToData(item.transform),
        geometry: meshToData(item.transformedPart.geo),
      }))
    )
  );

function observe() {
  const aggregation = seeded();
  const initial = candidates(aggregation);
  const chain = [];
  for (const step of corpus.steps) {
    const result = aggregation.placePartAtConnection(
      step.parent,
      step.connection,
      step.part,
      step.child_connection
    );
    if (result.value === null) throw new Error(result.diagnostics[0].message);
    chain.push(state(aggregation));
  }
  const subset = seeded();
  subset.aggregatedParts[0].connections[0].activeRules = [1];
  const subsetCandidates = candidates(subset);
  const result = subset.placePartAtConnection(0, 0, 'D', 1);
  if (result.value === null) throw new Error(result.diagnostics[0].message);
  return {
    generators: Object.fromEntries(
      corpus.generators.map((spec) => [
        spec.id,
        generatorRules(spec.options).map((rule) => rule.toData()),
      ])
    ),
    readers: corpus.reader_cases.map((raw) => ({
      constructor: constructedRule(raw).toData(),
      imported: Rule.fromData(clone(raw)).toData(),
    })),
    initial_candidates: initial,
    active_subset_candidates: subsetCandidates,
    active_subset_state: state(subset),
    chain,
    consumed_connection: candidates(aggregation),
    inactive_boolean_table: seeded().aggregatedParts[0].connections[1].rulesTable.map((rule) =>
      rule.toData()
    ),
  };
}
const observations = observe();

// Optional second leg: native GH readers check the JS observations.
if (process.env.WASP_RULE_OUTPUT) {
  writeFileSync(process.env.WASP_RULE_OUTPUT, `${JSON.stringify(observations, null, 2)}\n`);
}

describe('Rules against GH-Wasp', () => {
  it('replays an executed run of the pinned GH-Wasp core and component functions in Rhino', () => {
    expect(reference.provenance.kind).toBe('executed-gh-wasp-core-in-rhino');
    expect(reference.provenance.gh_commit).toBe('9bf05acd945e8581244a6ef3bf5a0733018c9b6d');
    expect(reference.provenance.scope).toContain('AST');
  });

  it.each(corpus.generators.map((spec) => spec.id))(
    '%s: generates the GH rule order and endpoints',
    (id) => {
      expect(observations.generators[id]).toEqual(expected.generators[id]);
    }
  );

  it.each([...corpus.reader_cases.entries()])(
    'rule %i: constructor and reader keep directed endpoints and the active flag',
    (i, raw) => {
      expect(constructedRule(raw).toData()).toEqual(expected.readers[i].constructor);
      const input = clone(raw);
      expect(Rule.fromData(input).toData()).toEqual(expected.readers[i].constructor);
      expect(input).toEqual(raw);
    }
  );

  it('keeps the second endpoint where the GH reader duplicates the first', () => {
    for (const [i, raw] of corpus.reader_cases.entries()) {
      expect(expected.readers[i].actual_reader.part2).toBe(raw.part1);
      expect(expected.readers[i].actual_reader.conn2).toBe(Number(raw.conn1));
      expect(observations.readers[i].imported.part2).toBe(raw.part2);
    }
  });

  it('treats the Rule active flag as metadata; active rule indices select usable Rules', () => {
    expect(observations.inactive_boolean_table).toEqual(expected.inactive_boolean_table);
    expect(observations.inactive_boolean_table[0].active).toBe(false);
    const connection = seeded().aggregatedParts[0].connections[0];
    connection.generateRulesTable([]);
    expect(connection.rulesTable).toEqual([]);
    expect(connection.activeRules).toEqual([]);
  });

  it('returns the same collision-checked candidates as GH', () => {
    expectNumeric(observations.initial_candidates, expected.initial_candidates);
  });

  it.each([0, 1])('forced step %i matches GH geometry, frames, rule tables and parenting', (i) => {
    expectNumeric(observations.chain[i], expected.chain[i]);
  });

  it.each(['connection', 'parent', 'aggregation'])(
    '%s queries skip disabled rule indices and keep the original ruleIndex',
    (scope) => {
      const aggregation = seeded();
      aggregation.aggregatedParts[0].connections[0].activeRules = [1];
      const query = (name) =>
        scope === 'connection'
          ? aggregation.getValidPlacementsAtConnection(name, 0, 0)
          : scope === 'parent'
            ? aggregation.getValidPlacementsAtParent(name, 0)
            : aggregation.getValidPlacementsForPart(name);
      expect(
        query('B').filter((item) => item.parentPartId === 0 && item.connectionId === 0)
      ).toEqual([]);
      const ruleIndices = query('D')
        .filter((item) => item.connectionId === 0)
        .map((item) => item.ruleIndex);
      expect(ruleIndices).toEqual([1]);
    }
  );

  it('lists only active Rules on an open connection', () => {
    const aggregation = seeded();
    aggregation.aggregatedParts[0].connections[0].activeRules = [1];
    const open = aggregation.getOpenConnections().find((item) => item.connectionId === 0);
    expect(open.rules.map((rule) => rule.partB)).toEqual(['D']);
  });

  it('places D through the same active subset as GH', () => {
    expectNumeric(observations.active_subset_candidates, expected.active_subset_candidates);
    expectNumeric(observations.active_subset_state, expected.active_subset_state);
  });

  it.each(['disabled_rule', 'wrong_direction', 'collision', 'unknown_part', 'consumed'])(
    'rejects a %s placement without changing Parts, connections or meshes',
    (reason) => {
      const aggregation =
        reason === 'wrong_direction' ? seeded([new Rule('B', 1, 'A', 0)]) : seeded();
      if (reason === 'disabled_rule')
        aggregation.aggregatedParts[0].connections[0].activeRules = [1];
      if (reason === 'consumed')
        expect(aggregation.placePartAtConnection(0, 0, 'B', 1).value).not.toBeNull();
      const before = state(aggregation);
      const target = reason === 'collision' ? 'C' : reason === 'unknown_part' ? 'Unknown' : 'B';
      expect(aggregation.placePartAtConnection(0, 0, target, 1).value).toBeNull();
      expect(state(aggregation)).toEqual(before);
    }
  );

  it('offers no candidates at a consumed connection where GH reports its inactive sentinel', () => {
    expect(expected.consumed_connection).toBe(-1);
    expect(observations.consumed_connection).toEqual([]);
  });
});

describe('generateRules', () => {
  const parts = ['A', 'B'].map((name) => ({
    name,
    connections: [
      { id: 0, type: 'x' },
      { id: 1, type: 'y' },
    ],
  }));

  it('pairs only equal connection types when useTypes is set', () => {
    const rules = generateRules({
      parts,
      selfPart: true,
      selfConnection: true,
      useTypes: true,
    }).value;
    expect(rules).toHaveLength(8);
    for (const rule of rules) expect(rule).toBeInstanceOf(Rule);
  });

  it('applies the GH defaults to omitted or null options and pairs grammar types', () => {
    const defaults = generateRules({ parts }).value.map((rule) => rule.toData());
    expect(defaults).toHaveLength(16);
    const nulls = generateRules({ parts, selfPart: null, useTypes: null, grammar: null });
    expect(nulls.value.map((rule) => rule.toData())).toEqual(defaults);
    expect(generateRules({ parts, grammar: ['x>y'] }).value).toHaveLength(4);
  });

  it('reports a non-object options argument and unknown options', () => {
    expect(generateRules(parts).diagnostics.map(({ code }) => code)).toEqual(['invalid_options']);
    expect(generateRules({ parts, self: true })).toMatchObject({
      value: null,
      diagnostics: [{ code: 'unsupported_option', path: 'self' }],
    });
  });
});

describe('Connection rule tables', () => {
  it('match direct table generation with duplicates, inactive Rules and later Rule edits', () => {
    const part = boxPart();
    const repeated = new Rule('A', 0, 'A', 1, false);
    const rules = [repeated, repeated, new Rule('B', 0, 'A', 1), new Rule('A', 1, 'A', 0)];
    for (let pass = 0; pass < 3; pass++) {
      part.resetPart(rules);
      for (const connection of part.connections) {
        const direct = connection.copy();
        direct.generateRulesTable(rules);
        expect(connection.rulesTable).toEqual(direct.rulesTable);
        expect(connection.activeRules).toEqual(direct.activeRules);
      }
      repeated.connectionA = 1;
      rules.push(new Rule('A', 0, 'A', 1));
    }
    part.connections[0].rulesTable.length = 0;
    expect(rules).toHaveLength(7);
  });

  it('use an overridden Connection table builder and skip holes in sparse Rule arrays', () => {
    const part = boxPart();
    const builder = vi.spyOn(part.connections[0], 'generateRulesTable');
    const rules = [];
    rules[2] = new Rule('A', 0, 'A', 1);
    part.resetPart(rules);
    expect(builder).toHaveBeenCalledWith(rules);
    expect(part.connections[0].rulesTable).toHaveLength(1);
  });
});
