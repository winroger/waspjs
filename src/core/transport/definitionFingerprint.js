/** WaspJS — content fingerprint of base Part definitions and rules; JS-specific transport helper. */
import { ModelError } from '../../contracts/results.js';
import { createSha256 } from './sha256.js';

/** Prefix naming the hash and the canonical form below; a new form gets a new prefix. */
const FINGERPRINT_PREFIX = 'sha256:';
const FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** Rules serialized per hash update, to bound intermediate strings. */
const RULE_BATCH = 4096;

/**
 * Cached fingerprints by rules array. Each entry keeps the Part and Rule references
 * it was computed from; a cache hit requires the same references in the same order.
 */
const fingerprints = new WeakMap();

/**
 * Serialize a JSON value with object keys in ascending UTF-16 order and arrays in
 * order. Numbers use JSON.stringify (shortest round-trip form; -0 is 0, non-finite
 * is null); undefined object values are skipped and undefined array items are null.
 * @internal
 * @param {unknown} value JSON-compatible value
 * @returns {string}
 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) {
    if (value.every((item) => typeof item === 'number')) return JSON.stringify(value);
    let text = '[';
    for (let i = 0; i < value.length; i++) text += (i ? ',' : '') + canonicalJson(value[i]);
    return `${text}]`;
  }
  let text = '{';
  for (const key of Object.keys(value).sort()) {
    if (value[key] === undefined) continue;
    text += `${text.length > 1 ? ',' : ''}${JSON.stringify(key)}:${canonicalJson(value[key])}`;
  }
  return `${text}}`;
}

/**
 * Stable content fingerprint of a definition set: the base Parts and rules of an
 * Aggregation (its placed Parts, name, seed, mode and kept dataset records are not
 * included). Used by placement records to refer to the definitions they were saved
 * against instead of embedding them.
 *
 * The value is "sha256:" followed by the lowercase hex SHA-256 of the UTF-8 text
 * `{"parts":[P0,P1,...],"rules":[R0,R1,...]}`, where Pi is the canonical JSON of
 * `part.toData()` for each base Part in getBaseParts() order and Ri that of
 * `rule.toData()` in rule order. Canonical JSON sorts object keys and keeps array
 * order, so the value does not depend on key order in the source file, but does
 * depend on Part and rule order, which affect rule tables and random growth.
 * Definitions that load from equivalent files give equal fingerprints.
 *
 * The result is cached per rules array and reused while the same Part and Rule
 * objects are present in the same order; in-place edits of a Part or Rule are not
 * detected, so treat fingerprinted definitions as read-only.
 * This is an identity check for content, not a security feature: it does not
 * authenticate definitions or protect against deliberate tampering.
 * @param {import('../aggregation.js').Aggregation} definitions Aggregation whose
 *   base Parts and rules are fingerprinted, typically a loaded catalog
 * @returns {string} "sha256:" and 64 lowercase hex digits
 * @throws {ModelError} definitions does not provide base Parts and a rules array,
 *   or a base Part cannot be serialized
 */
export function definitionFingerprint(definitions) {
  if (typeof definitions?.getBaseParts !== 'function' || !Array.isArray(definitions.rules))
    throw new ModelError(
      'Definitions must be an Aggregation with base Parts and rules',
      'invalid_definitions'
    );
  const parts = definitions.getBaseParts();
  const rules = definitions.rules;
  const cached = fingerprints.get(rules);
  if (cached && sameItems(cached.parts, parts) && sameItems(cached.rules, rules))
    return cached.fingerprint;

  const hash = createSha256();
  hash.update('{"parts":[');
  parts.forEach((part, index) => hash.update((index ? ',' : '') + canonicalJson(part.toData())));
  hash.update('],"rules":[');
  for (let start = 0; start < rules.length; start += RULE_BATCH) {
    let text = '';
    const end = Math.min(start + RULE_BATCH, rules.length);
    for (let i = start; i < end; i++)
      text += (i ? ',' : '') + (rules[i] === undefined ? 'null' : canonicalJson(rules[i].toData()));
    hash.update(text);
  }
  hash.update(']}');
  const fingerprint = FINGERPRINT_PREFIX + hash.digestHex();
  fingerprints.set(rules, { parts, rules: [...rules], fingerprint });
  return fingerprint;
}

/**
 * Record a fingerprint that was computed and stored earlier, for example at catalog
 * publication, so toPlacementData/fromPlacementData and definitionFingerprint reuse
 * it instead of hashing the definitions again. The value is trusted as given and is
 * kept while the same Part and Rule objects are present in the same order, like a
 * computed one; verify the source bytes (e.g. a storage checksum) before trusting it.
 * @param {import('../aggregation.js').Aggregation} definitions Aggregation whose base
 *   Parts and rules the fingerprint describes
 * @param {string} fingerprint "sha256:" and 64 lowercase hex digits
 * @returns {void}
 * @throws {ModelError} invalid_definitions when definitions does not provide base
 *   Parts and a rules array; invalid_fingerprint for a malformed fingerprint
 */
export function setDefinitionFingerprint(definitions, fingerprint) {
  if (typeof definitions?.getBaseParts !== 'function' || !Array.isArray(definitions.rules))
    throw new ModelError(
      'Definitions must be an Aggregation with base Parts and rules',
      'invalid_definitions'
    );
  if (typeof fingerprint !== 'string' || !FINGERPRINT_PATTERN.test(fingerprint))
    throw new ModelError(
      'Expected "sha256:" followed by 64 lowercase hex digits',
      'invalid_fingerprint',
      'fingerprint'
    );
  const rules = definitions.rules;
  fingerprints.set(rules, { parts: definitions.getBaseParts(), rules: [...rules], fingerprint });
}

function sameItems(first, second) {
  if (first.length !== second.length) return false;
  for (let i = 0; i < first.length; i++) if (first[i] !== second[i]) return false;
  return true;
}
