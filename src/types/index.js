/** WaspJS — JSDoc shapes of wire records and runtime values; type-only, re-exported by index.js. */
/**
 * Owned runtime editing value, not a wire record or runtime checkpoint. Created by
 * Aggregation.extractFragment and accepted only by a matching library installation.
 * @typedef {Object} AssemblyFragment
 * @property {import('../core/part.js').Part[]} parts Independent selected instances
 */

/**
 * Result value of Aggregation.insertFragment.
 * @typedef {Object} FragmentInsertion
 * @property {import('../core/part.js').Part[]} parts Inserted Parts in fragment order
 * @property {Map<number|string, number>} idMap Fragment Part ID to new Part ID
 */

/**
 * One Part of Aggregation.placeParts. A root has no parent and no joint fields; a
 * connected Part has parent, connOnParent and connToParent and no transform.
 * @typedef {Object} PartPlacementEntry
 * @property {number|string} [id] Unused ID; omitted or null allocates one from nextId
 * @property {string} name Base definition name
 * @property {import('three').Matrix4|null} [transform] Root only: cumulative
 *   positive-rigid pose, as Part.transformation; omitted or null keeps the base pose
 * @property {number|string|null} [parent] ID of a placed Part or of an entry with an
 *   explicit ID
 * @property {number|null} [connOnParent] Open connection index on the parent
 * @property {number|null} [connToParent] Connection index on this Part
 */

/**
 * @typedef {{x: number, y: number, z: number}} Vector3Like
 */

/**
 * Finite model-coordinate segment endpoints for collider line queries.
 * @typedef {{start: Vector3Like, end: Vector3Like}} SegmentData
 */

/**
 * Row-major matrix record: M<row><column>.
 * @typedef {Object} TransformData
 * @property {number} M00
 * @property {number} M01
 * @property {number} M02
 * @property {number} M03
 * @property {number} M10
 * @property {number} M11
 * @property {number} M12
 * @property {number} M13
 * @property {number} M20
 * @property {number} M21
 * @property {number} M22
 * @property {number} M23
 * @property {number} M30
 * @property {number} M31
 * @property {number} M32
 * @property {number} M33
 */

/**
 * Serialized connection frame. X/Y is authoritative when present; alternatively
 * X/Z-only input is accepted. At least one of yaxis and zaxis is required.
 * @typedef {Object} PlaneData
 * @property {number[]} origin
 * @property {number[]} xaxis
 * @property {number[]} [yaxis]
 * @property {number[]} [zaxis]
 */

/**
 * Unknown keys are kept and written back unchanged.
 * @typedef {Object} ConnectionData
 * @property {PlaneData} plane
 * @property {string} type
 * @property {string} part
 * @property {number|string|null} id Integer or integer string
 */

/**
 * Unknown keys are kept and written back unchanged.
 * @typedef {Object} RuleData
 * @property {string} part1
 * @property {number|string} conn1 Integer or integer string
 * @property {string} part2
 * @property {number|string} conn2 Integer or integer string
 * @property {boolean|null} [active] Null or omitted reads as true
 */

/**
 * Model-coordinate mesh transport, distinct from a runtime Three.js Mesh.
 * @typedef {Object} MeshData
 * @property {number[][]} vertices XYZ coordinates
 * @property {number[][]} faces Triangle or quad vertex indices
 */

/**
 * Unknown keys are kept and written back unchanged.
 * @typedef {Object} ColliderData
 * @property {MeshData[]} geometry Serialized model-space meshes.
 * @property {boolean} multiple Alternative variants rather than a composite obstacle.
 * @property {boolean} check_all Enumerate all free variants when checking parts.
 * @property {ConnectionData[]} connections
 * @property {number[]} valid_connections Free geometry indices, not Connection.id values.
 */

/**
 * A typed GH transport record. Unsupported payloads may be retained statically.
 * @typedef {Object} AttributeValueData
 * @property {string} type
 * @property {unknown} value
 * @property {boolean} valid
 */

/**
 * Unknown keys are kept and written back unchanged. Compatibility limitation: a
 * SmartAttribute record keeps its class_type, connections and conn_mask unevaluated.
 * @typedef {Object} AttributeData
 * @property {'Attribute'|'SmartAttribute'} class_type
 * @property {string} name
 * @property {AttributeValueData[]} values
 * @property {boolean} transformable
 */

/**
 * Unknown keys are kept and written back unchanged. Compatibility limitation:
 * an AdvancedPart record loads as Part, keeping its class_type and AdvancedPart-only
 * keys; a kept add_collider follows placement, other keys are not evaluated.
 * @typedef {Object} PartData
 * @property {'Part'|'AdvancedPart'} class_type
 * @property {string} name
 * @property {number|string|null} id
 * @property {MeshData} [geometry]
 * @property {ConnectionData[]} connections
 * @property {number[]} active_connections
 * @property {ColliderData} [collider]
 * @property {TransformData} transform
 * @property {number} dim
 * @property {number|string|null} parent
 * @property {number|string|null} conn_on_parent
 * @property {number|string|null} conn_to_parent
 * @property {Array<number|string>} children
 * @property {unknown} field
 * @property {AttributeData[]} [attributes] Omitted on a placed record: recovered from the base
 */

/**
 * Serialized edge. Unknown keys are kept and written back unchanged.
 * @typedef {Object} GraphEdgeData
 * @property {number|string} start
 * @property {number|string} end
 * @property {number} conn_start
 * @property {number} conn_end
 */

/**
 * Runtime edge in Graph.graphDictionary and Graph.getEdgesAttributes.
 * @typedef {Object} GraphEdge
 * @property {number|string} start
 * @property {number|string} end
 * @property {number} connStart Connection index on the start Part
 * @property {number} connEnd Connection index on the end Part
 */

/**
 * Unknown keys are kept and written back unchanged. Compatibility limitation:
 * mode, field, catalog and global_constraints are kept but not evaluated;
 * placement and growth behave as mode 0.
 * @typedef {Object} AggregationData
 * @property {'Aggregation'} [object_type]
 * @property {string} name
 * @property {PartData[]} parts
 * @property {RuleData[]} rules
 * @property {number|null} rnd_seed
 * @property {unknown} [mode] Stored GH mode
 * @property {boolean} [coll_check]
 * @property {Array<Record<string, unknown>>|null} [field] Kept GH scalar Field records
 * @property {Record<string, Record<string, GraphEdgeData>>} [graph]
 * @property {boolean} [include_aggr_geo]
 * @property {Record<string, PartData>|Array<PartData>} [aggregated_parts]
 * @property {Array<number|string>} [aggregated_parts_sequence]
 * @property {Array<Record<string, unknown>>} [global_constraints] Kept GH global constraint
 *   records
 * @property {Record<string, unknown>|null} [catalog] Kept GH PartCatalog record
 */

/**
 * Candidate returned by placement queries; not yet registered.
 * @typedef {Object} PlacementOption
 * @property {number|string} parentPartId
 * @property {number} connectionId
 * @property {string} partName
 * @property {number} connectionBId
 * @property {number} ruleIndex Index into the complete connection rules_table
 * @property {import('three').Matrix4} transform
 * @property {import('../core/part.js').Part} transformedPart Independent preview
 */

/**
 * Open connection slot returned by Aggregation.getOpenConnections. The plane and
 * rules are live references.
 * @typedef {Object} OpenConnection
 * @property {number|string} partId
 * @property {number} connectionId Index into the Part's connections
 * @property {import('../core/plane.js').Plane} plane
 * @property {string} type
 * @property {import('../core/rule.js').Rule[]} rules Usable rules selected by activeRules
 */

/**
 * Pairwise collider blockage entry of Aggregation.getCollisionReport.
 * @typedef {Object} CollisionReportEntry
 * @property {number|string} firstId
 * @property {number|string} secondId
 * @property {boolean} firstBlocked The first Part's collider is blocked by the second
 * @property {boolean} secondBlocked The second Part's collider is blocked by the first
 */

/**
 * Options of Aggregation.getConnectionContacts.
 * @typedef {Object} ContactOptions
 * @property {import('../core/part.js').Part|null} [part] Match only this Part's
 *   connections; null by default
 * @property {number} [tolerance] Strict origin distance in model units; 0.002 by default
 * @property {number} [angleTolerance] Radians between one normal and the reversed
 *   other; 1e-5 by default
 * @property {boolean} [checkRules] Keep only pairs that a rule permits in either
 *   direction, by part names and connection indices in ruleIndex; Rule.active and
 *   per-slot activeRules are not consulted. False by default
 */

/**
 * Two coinciding connection frames that are not joined to each other.
 * @typedef {Object} ConnectionContact
 * @property {number|string} firstId
 * @property {number} firstConnectionId Index into the first Part's connections
 * @property {number|string} secondId
 * @property {number} secondConnectionId Index into the second Part's connections
 */

/**
 * @typedef {Object} Diagnostic
 * @property {'error'|'warning'} severity
 * @property {string} code Machine-readable reason.
 * @property {string} path Input-relative location; empty for the action as a whole.
 * @property {string} message Human-readable explanation.
 */

/**
 * @template T
 * @typedef {Object} WorkflowResult
 * @property {T|null} value Null on expected failure; successful values may carry warnings.
 * @property {Diagnostic[]} diagnostics
 */

/**
 * @typedef {Object} GrowthProgress
 * @property {number} requested
 * @property {number} added Actual successful additions, retained when growth stops.
 * @property {boolean} completed
 * @property {string|null} reason Machine-readable normal stop reason, or null on completion.
 */

/**
 * One placed Part of a placement record, in sequence order. Geometry, collider,
 * connection frames, dim, field and kept record keys come from the named base
 * definition placed at transform. Unknown entry keys are dropped.
 * @typedef {Object} PlacedPartData
 * @property {number|string} id
 * @property {string} name Base definition name
 * @property {TransformData} transform Cumulative placement, as Part.transformation
 * @property {number|string|null} parent
 * @property {number|null} conn_on_parent
 * @property {number|null} conn_to_parent
 * @property {number[]} active_connections Open connection indices
 * @property {Array<number|string>} [children] Only when not the sequence order of
 *   the Parts whose parent this is
 * @property {AttributeData[]} [attributes] Only when not the base attributes placed
 *   at transform
 */

/**
 * WaspJS placement record: a compact project format that refers to its base Parts
 * and rules by fingerprint instead of embedding them. JS-specific, not a GH format.
 * Unknown top-level keys are kept and written back unchanged.
 * @typedef {Object} PlacementData
 * @property {'waspjs.placement'} format
 * @property {1} version
 * @property {string} name
 * @property {{fingerprint: string}} definitions definitionFingerprint of the definitions
 * @property {number} next_id Next numeric Part ID; IDs below it are never reused
 * @property {boolean} coll_check
 * @property {unknown} mode Stored GH mode
 * @property {number} rnd_seed Seed only; the random cursor is not stored
 * @property {Record<string, Record<string, GraphEdgeData>>} [graph] Only when not the
 *   sequence graph of the parent joints
 * @property {PlacedPartData[]} parts
 */

// Makes this file a module for JSDoc import() types; it has no runtime export.
export {};
