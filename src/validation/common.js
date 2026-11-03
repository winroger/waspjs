/**
 * WaspJS — shared workflow validation policies and diagnostics.
 * JS-specific helpers; GH component defaults are applied by the calling workflow.
 */

/** @internal Add a contextual issue without requiring a UI or throwing for user input. */
export function issue(diagnostics, code, path, message, severity = 'error') {
    diagnostics.push({ severity, code, path, message });
}

/** @internal GH reserved characters apply to authoring, not legacy import. */
export function validateName(value, path, diagnostics, allowEmpty = false) {
    if (typeof value !== 'string' || (!allowEmpty && value.length === 0) || /[_|> ]/.test(value)) {
        issue(diagnostics, 'invalid_name', path, 'Expected a string without _, |, > or spaces' + (allowEmpty ? '' : ', and not empty'));
    }
}

/** @internal Record validation or construction failure with a workflow-relative location. */
export function inputDiagnostic(diagnostics, error, path = error.path ?? '') {
    issue(diagnostics, error.code ?? 'construction_failed', path, error.message);
}

/** @internal Reject values JSON cannot preserve; recursion tracks ancestors, not shared references. */
export function validateJson(value, path, diagnostics, ancestors = new Set()) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean'
        || (typeof value === 'number' && Number.isFinite(value))) return;
    if (typeof value !== 'object' || ancestors.has(value)
        || (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
        issue(diagnostics, 'invalid_json', path, 'Expected finite JSON data without cycles or runtime objects');
        return;
    }
    ancestors.add(value);
    // Entries alone would miss sparse array elements, which JSON would replace with null.
    const entries = Array.isArray(value) ? Array.from({ length: value.length }, (_, i) => [i, value[i]]) : Object.entries(value);
    for (const [key, child] of entries) validateJson(child, `${path}[${JSON.stringify(key)}]`, diagnostics, ancestors);
    ancestors.delete(value);
}

/** @internal All-or-nothing construction; advisory warnings do not prevent a value. */
export function hasErrors(diagnostics) {
    return diagnostics.some(item => item.severity === 'error');
}

/** @internal Rebase child workflow diagnostics without changing their source objects. */
export function appendDiagnostics(diagnostics, items, prefix) {
    diagnostics.push(...items.map(item => ({ ...item,
        path: prefix + (item.path ? (item.path.startsWith('[') ? '' : '.') + item.path : '') })));
}

/** @internal Validate workflow option structure before callers read properties. */
export function validateOptions(options, allowed, diagnostics) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
        issue(diagnostics, 'invalid_options', '', 'Provide creation options');
        return false;
    }
    for (const key of Object.keys(options)) {
        if (!allowed.includes(key)) issue(diagnostics, 'unsupported_option', key, 'Unsupported creation option');
    }
    return true;
}

/** @internal Adapt explicit diagnostics to legacy throwing Operations without changing return shape. */
export function throwInputErrors(diagnostics) {
    const first = diagnostics.find(d => d.severity === 'error');
    if (first) {
        const error = new Error(first.message);
        error.code = first.code;
        error.path = first.path;
        error.diagnostics = diagnostics;
        throw error;
    }
}
