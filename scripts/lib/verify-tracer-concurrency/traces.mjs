/**
 * Reads X-Ray trace documents into a flat list of nodes and describes the tree.
 *
 * X-Ray can return a subsegment in two forms: nested in the `subsegments` array of its
 * parent's document, or as its own document with `type: "subsegment"` and `parent_id`.
 * In Lambda the X-Ray SDK streams every closed subsegment of the facade segment as its own
 * document. `flattenTrace()` accepts both forms, so the checks do not depend on how X-Ray
 * assembled the trace.
 *
 * Pure module: no I/O.
 *
 * @module scripts/lib/verify-tracer-concurrency/traces
 */
import { DYNAMODB_OPERATIONS, DYNAMODB_SUBSEGMENT_NAME, PACKAGE_OPERATIONS } from "./conditions.mjs";

/** An X-Ray trace id: version 1, 8 hexadecimal characters of time, 24 of random. */
export const TRACE_ID_PATTERN = /^1-[0-9a-f]{8}-[0-9a-f]{24}$/;

/** An X-Ray segment or subsegment id: 16 hexadecimal characters. */
export const SEGMENT_ID_PATTERN = /^[0-9a-f]{16}$/;

/**
 * One segment or subsegment of a trace.
 *
 * @typedef {Object} TraceNode
 * @property {string} id - Segment or subsegment id
 * @property {string} name - Name, for example `cache-read` or `DynamoDB`
 * @property {string|null} parentId - Id of the parent, from the nesting or from `parent_id`. null for a root segment
 * @property {string|null} origin - `origin` of a segment, for example `AWS::Lambda::Function`
 * @property {string|null} namespace - `namespace`, for example `aws`
 * @property {boolean} closed - True when the document has an `end_time` and is not `in_progress`
 * @property {boolean} error - The `error` flag
 * @property {boolean} fault - The `fault` flag
 */

/**
 * Parse the `_X_AMZN_TRACE_ID` value that the handler read.
 *
 * @param {unknown} header - For example `Root=1-5759e988-bd862e3fe1be46a994272793;Parent=53995c3f42cd8ad8;Sampled=1`
 * @returns {{root: string|null, parent: string|null, sampled: boolean|null}} The fields. A field that is missing or malformed is null
 * @example
 * parseTraceHeader("Root=1-5759e988-bd862e3fe1be46a994272793;Parent=53995c3f42cd8ad8;Sampled=1").sampled; // true
 */
export function parseTraceHeader(header) {
	const fields = {};
	if (typeof header === "string") {
		for (const part of header.split(";")) {
			const equals = part.indexOf("=");
			if (equals > 0) {
				fields[part.slice(0, equals).trim()] = part.slice(equals + 1).trim();
			}
		}
	}
	return {
		root: TRACE_ID_PATTERN.test(fields.Root ?? "") ? fields.Root : null,
		parent: SEGMENT_ID_PATTERN.test(fields.Parent ?? "") ? fields.Parent : null,
		sampled: fields.Sampled === "1" ? true : fields.Sampled === "0" ? false : null
	};
}

/**
 * Whether a value is an X-Ray trace id.
 *
 * @param {unknown} value - Candidate
 * @returns {boolean} True for a version 1 trace id
 * @example
 * isValidTraceId("1-5759e988-bd862e3fe1be46a994272793"); // true
 */
export function isValidTraceId(value) {
	return typeof value === "string" && TRACE_ID_PATTERN.test(value);
}

function visit(doc, parentFromNesting, nodes) {
	if (doc === null || typeof doc !== "object" || typeof doc.id !== "string") {
		return;
	}
	const parentId = parentFromNesting ?? (typeof doc.parent_id === "string" ? doc.parent_id : null);
	const node = {
		id: doc.id,
		name: typeof doc.name === "string" ? doc.name : "",
		parentId,
		origin: typeof doc.origin === "string" ? doc.origin : null,
		namespace: typeof doc.namespace === "string" ? doc.namespace : null,
		closed: doc.in_progress !== true && typeof doc.end_time === "number",
		error: doc.error === true,
		fault: doc.fault === true
	};
	const known = nodes.get(doc.id);
	// The same id can arrive twice (nested and as its own document). Keep the first, and fill in what it lacked
	if (known) {
		known.parentId ??= node.parentId;
		known.closed ||= node.closed;
	} else {
		nodes.set(doc.id, node);
	}
	for (const child of Array.isArray(doc.subsegments) ? doc.subsegments : []) {
		visit(child, doc.id, nodes);
	}
}

/**
 * Turn one trace of `aws xray batch-get-traces` into a flat list of nodes.
 *
 * A document that is not valid JSON is skipped.
 *
 * @param {{Id?: string, Segments?: Array<{Id?: string, Document?: string}>}} trace - One entry of `Traces`
 * @returns {TraceNode[]} Every segment and subsegment, each id once, in document order
 * @example
 * const nodes = flattenTrace(output.Traces[0]);
 * nodes.filter((node) => node.name === "cache-read").length; // 2
 */
export function flattenTrace(trace) {
	const nodes = new Map();
	for (const segment of Array.isArray(trace?.Segments) ? trace.Segments : []) {
		let doc;
		try {
			doc = JSON.parse(segment?.Document ?? "");
		} catch {
			continue;
		}
		visit(doc, null, nodes);
	}
	return [...nodes.values()];
}

/**
 * Turn segment documents into a flat list of nodes. Used for documents that were not
 * read through X-Ray, for example those captured from the X-Ray SDK in a local test.
 *
 * @param {Array<Object|string>} documents - Segment and subsegment documents, as objects or JSON text
 * @returns {TraceNode[]} Every segment and subsegment, each id once
 * @example
 * flattenDocuments([{ id: "a1b2c3d4e5f60718", name: "cache-read", parent_id: "1111111111111111", type: "subsegment", start_time: 1, end_time: 2 }]);
 */
export function flattenDocuments(documents) {
	return flattenTrace({ Segments: documents.map((doc) => ({ Document: typeof doc === "string" ? doc : JSON.stringify(doc) })) });
}

/**
 * The nearest ancestor of a node that is a package operation (`cache-read`, `cache-write`
 * or `endpoint-request`).
 *
 * The walk follows parent ids inside the trace and stops at the first package operation.
 * A parent id that is not in the trace ends the walk. A parent chain that loops ends the
 * walk with no owner, so a malformed trace cannot assign a node to an operation by going
 * around the loop.
 *
 * @private
 * @param {TraceNode} node - Node whose owner is wanted
 * @param {Map<string, TraceNode>} byId - Every node of the trace by id
 * @returns {TraceNode|null} The nearest package-operation ancestor, or null when there is none
 * @example
 * // cache-read > DynamoDB > DynamoDB (AWS::DynamoDB::Table): both DynamoDB nodes give the cache-read
 * nearestOperationAncestor(tableNode, byId).name; // "cache-read"
 */
function nearestOperationAncestor(node, byId) {
	const visited = new Set([node.id]);
	let parentId = node.parentId;
	while (parentId !== null && byId.has(parentId) && !visited.has(parentId)) {
		const parent = byId.get(parentId);
		if (PACKAGE_OPERATIONS.includes(parent.name)) {
			return parent;
		}
		visited.add(parentId);
		parentId = parent.parentId;
	}
	return null;
}

/**
 * What one sampled invocation's trace holds, compared with where its package subsegments
 * must be.
 *
 * A DynamoDB node belongs to its nearest package-operation ancestor. The AWS SDK
 * instrumentation records a DynamoDB call as a `DynamoDB` subsegment, and X-Ray adds an
 * inferred `DynamoDB` segment (origin `AWS::DynamoDB::Table`) under it, so both levels of
 * that tree belong to the `cache-read` or `cache-write` that made the call. A DynamoDB node
 * whose nearest package operation is an `endpoint-request`, or that has no package
 * operation above it, is stray. Because the nearest operation is used, a `cache-read`
 * nested under another `cache-read` (the v1.4.1 defect) owns the DynamoDB tree, and the
 * outer one is reported as holding none.
 *
 * @param {TraceNode[]} nodes - Nodes of the invocation's trace
 * @param {string|null} expectedParentId - Id that must be the parent of every package subsegment, or null when none is checked
 * @returns {{counts: Object<string, number>, misparented: Array<{name: string, id: string, parentId: string|null, parentName: string|null}>, unclosed: Array<{name: string, id: string}>, missingDynamo: Array<{name: string, id: string}>, dynamoByOperation: Array<{name: string, id: string, dynamo: number}>, strayDynamo: Array<{id: string, parentId: string|null, parentName: string|null, ownerId: string|null, ownerName: string|null}>, expectedParentFound: boolean}} Analysis. `dynamo` counts every DynamoDB node the operation owns. `ownerId` and `ownerName` name the nearest package operation of a stray DynamoDB node, or are null when it has none
 * @example
 * const analysis = analyzeTrace(nodes, "53995c3f42cd8ad8");
 * analysis.misparented.length; // 0 when every package subsegment is a child of the expected parent
 */
export function analyzeTrace(nodes, expectedParentId) {
	const byId = new Map(nodes.map((node) => [node.id, node]));
	const nameOf = (id) => (id !== null && byId.has(id) ? byId.get(id).name : null);
	const counts = Object.fromEntries(PACKAGE_OPERATIONS.map((name) => [name, 0]));
	const misparented = [];
	const unclosed = [];
	const missingDynamo = [];
	const dynamoByOperation = [];
	const strayDynamo = [];
	const ownedDynamo = new Map();
	for (const node of nodes) {
		if (node.name !== DYNAMODB_SUBSEGMENT_NAME) {
			continue;
		}
		const owner = nearestOperationAncestor(node, byId);
		if (owner !== null && DYNAMODB_OPERATIONS.includes(owner.name)) {
			ownedDynamo.set(owner.id, (ownedDynamo.get(owner.id) ?? 0) + 1);
		} else {
			strayDynamo.push({ id: node.id, parentId: node.parentId, parentName: nameOf(node.parentId), ownerId: owner?.id ?? null, ownerName: owner?.name ?? null });
		}
	}
	for (const node of nodes) {
		if (!PACKAGE_OPERATIONS.includes(node.name)) {
			continue;
		}
		counts[node.name]++;
		if (expectedParentId !== null && node.parentId !== expectedParentId) {
			misparented.push({ name: node.name, id: node.id, parentId: node.parentId, parentName: nameOf(node.parentId) });
		}
		if (!node.closed) {
			unclosed.push({ name: node.name, id: node.id });
		}
		if (DYNAMODB_OPERATIONS.includes(node.name)) {
			const dynamo = ownedDynamo.get(node.id) ?? 0;
			dynamoByOperation.push({ name: node.name, id: node.id, dynamo });
			if (dynamo === 0) {
				missingDynamo.push({ name: node.name, id: node.id });
			}
		}
	}
	return {
		counts,
		misparented,
		unclosed,
		missingDynamo,
		dynamoByOperation,
		strayDynamo,
		expectedParentFound: expectedParentId !== null && byId.has(expectedParentId)
	};
}

/**
 * Indented text of a trace tree, for the report.
 *
 * Each line holds the name, the id and, for a node whose parent is not in the trace, the
 * parent id. A node whose parent is not in the trace is shown at the top level.
 *
 * @param {TraceNode[]} nodes - Nodes of one trace
 * @returns {string} One line per node
 * @example
 * renderTree(nodes); // "AWS::Lambda::Function cachedata-verify-tracer-3fa9c01b (id ...)\n  cache-read (id ...)"
 */
export function renderTree(nodes) {
	if (nodes.length === 0) {
		return "(no segment)";
	}
	const ids = new Set(nodes.map((node) => node.id));
	const children = new Map();
	for (const node of nodes) {
		const key = node.parentId !== null && ids.has(node.parentId) ? node.parentId : null;
		if (!children.has(key)) {
			children.set(key, []);
		}
		children.get(key).push(node);
	}
	const lines = [];
	const seen = new Set();
	const walk = (node, depth) => {
		if (seen.has(node.id)) {
			return;
		}
		seen.add(node.id);
		const flags = [node.closed ? null : "open", node.error ? "error" : null, node.fault ? "fault" : null].filter(Boolean);
		const label = node.origin ? `${node.origin} ${node.name}` : node.name;
		const parent = depth === 0 && node.parentId !== null ? `, parent ${node.parentId}` : "";
		lines.push(`${"  ".repeat(depth)}${label} (id ${node.id}${parent}${flags.length > 0 ? `, ${flags.join(", ")}` : ""})`);
		for (const child of children.get(node.id) ?? []) {
			walk(child, depth + 1);
		}
	};
	for (const root of children.get(null) ?? []) {
		walk(root, 0);
	}
	// Nodes whose parent chain loops never reach a root. Show them at the top level so none is hidden
	for (const node of nodes) {
		walk(node, 0);
	}
	return lines.join("\n");
}
