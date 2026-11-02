/**
 * WaspJS — checked connection authoring from model-coordinate planes.
 * GH-Wasp component counterpart: src/ghComp/Wasp_Connection From Plane.py::main.
 */
import { Connection } from '../core/connection.js';
import { validateConnectionsFromPlanes } from '../validation/connections.js';
import { validateOptions, hasErrors, inputDiagnostic } from '../validation/common.js';

/**
 * Validate all inputs before constructing independent connections, owner "" / ID -1.
 * GH-Wasp difference: any invalid item rejects the whole batch instead of skipping it.
 * No serialized-plane or coordinate/unit conversion is performed.
 * @param {object} options
 * @param {import('../core/plane.js').Plane[]} options.planes Nonempty runtime frames
 * @param {string[]} [options.types=[]] Empty => ""; one broadcasts; otherwise one per frame
 * @returns {{value: Connection[]|null, diagnostics: Array<{severity: string, code: string, path: string, message: string}>}}
 */
export function createConnectionsFromPlanes(options) {
    const diagnostics = [];
    if (!validateOptions(options, ['planes', 'types'], diagnostics)) return { value: null, diagnostics };
    const { planes, types = [] } = options;
    diagnostics.push(...validateConnectionsFromPlanes(planes, types));
    if (hasErrors(diagnostics)) return { value: null, diagnostics };
    try {
        const value = planes.map((plane, i) => new Connection(plane, types.length === 1 ? types[0] : types[i] ?? '', '', -1));
        return { value, diagnostics };
    } catch (error) {
        inputDiagnostic(diagnostics, error);
        return { value: null, diagnostics };
    }
}
