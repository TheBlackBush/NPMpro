import assert from "node:assert/strict";
import { it } from "node:test";
import { parseLiveLogQuery } from "../lib/logs/query.js";
import { SOURCES } from "../lib/logs/sources.js";
import { getCompiledSchema } from "../schema/index.js";

// The stream parameters are written twice: in the OpenAPI schema (the reference) and in lib/logs/query.js (the
// check). This pins that both accept and refuse the same values.

const HISTORY_MAX = 999999;
const parameters = async () => {
	const schema = await getCompiledSchema();
	const list = schema.paths["/monitoring/logs/stream"].get.parameters.filter((p) => p.in === "query");
	return Object.fromEntries(list.map((p) => [p.name, p]));
};
const accepts = (query) => {
	try {
		parseLiveLogQuery(query, { historyMax: HISTORY_MAX });
		return true;
	} catch {
		return false;
	}
};
const BASE = { source: "access" };
const matches = (param, value) => {
	const { schema } = param;
	if (schema.enum && !schema.enum.includes(value)) return false;
	if (schema.pattern && !new RegExp(schema.pattern, "u").test(value)) return false;
	return !(schema.maxLength !== undefined && value.length > schema.maxLength);
};

it("lists exactly the parameters the parser knows, source required", async () => {
	const params = await parameters();
	assert.deepEqual(
		Object.keys(params).sort((a, b) => a.localeCompare(b)),
		["hide_local", "history", "host", "q", "redact", "source", "status"],
	);
	assert.deepEqual(
		Object.keys(params).filter((name) => params[name].required),
		["source"],
	);
	assert.deepEqual(params.source.schema.enum, SOURCES);
	assert.equal(accepts({}), false);
});

it("accepts and refuses the same values as the schema", async () => {
	const params = await parameters();
	const samples = {
		source: [...SOURCES, "", "ACCESS", "other"],
		host: [
			"proxy-1",
			"redirection-12",
			"dead-9",
			"default",
			"npmpro",
			"proxy-0",
			"proxy-01",
			"proxy-12345678901",
			"x",
			"",
		],
		status: ["2xx", "2xx,5xx", "other", "6xx", "2xx,", ",2xx", "2XX", ""],
		redact: ["0", "1", "2", "", "true"],
		hide_local: ["0", "1", "2", "", "true"],
		history: ["0", "1", "999999", "1000000", "01", "-1", "1.5", "", "a"],
		q: ["a", "a".repeat(200), "a".repeat(201)],
	};
	for (const [name, values] of Object.entries(samples)) {
		for (const value of values) {
			const query = { ...BASE, [name]: value };
			if (name === "source") delete query.source;
			// the parser also refuses a status or host that does not fit the source; the samples use access, and a
			// stream host is checked separately
			const expected = matches(params[name], value) && !(name === "host" && value.startsWith("stream-"));
			const parsed = name === "source" ? accepts({ source: value }) : accepts(query);
			assert.equal(parsed, expected, `${name}=${JSON.stringify(value)}`);
		}
	}
	assert.equal(accepts({ source: "stream", host: "stream-3" }), true);
	assert.equal(params.host.schema.pattern.includes("stream"), true);
});

it("trims q and treats a blank q as none (documented in the schema)", () => {
	assert.equal(parseLiveLogQuery({ source: "access", q: "  a " }, { historyMax: 10 }).q, "a");
	assert.equal("q" in parseLiveLogQuery({ source: "access", q: "   " }, { historyMax: 10 }), false);
});
