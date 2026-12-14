import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { earlyGeoGates } from "../lib/geo-early.js";

const A = { id: 3, drop: false };
const B = { id: 5, drop: true };
const list = (...gates) => ({ geo_gates: gates });
const location = (overrides = {}) => ({ path: "/app", location_type: "", access_list: list(A, B), ...overrides });

describe("earlyGeoGates", () => {
	it("takes the gates of location / when there are no custom locations, in their order", () => {
		assert.deepEqual(earlyGeoGates({ access_list: list(A, B) }), [A, B]);
		assert.deepEqual(earlyGeoGates({ access_list: list(B, A), locations: [] }), [B, A]);
	});

	it("is empty without gates on location /", () => {
		assert.deepEqual(earlyGeoGates({}), []);
		assert.deepEqual(earlyGeoGates({ access_list: list() }), []);
		assert.deepEqual(earlyGeoGates({ locations: [location()] }), []);
	});

	it("keeps only the gates every enabled custom location has", () => {
		assert.deepEqual(earlyGeoGates({ access_list: list(A, B), locations: [location()] }), [A, B]);
		assert.deepEqual(
			earlyGeoGates({ access_list: list(A, B), locations: [location(), location({ access_list: list(B) })] }),
			[B],
		);
		// a public location (no list) or a list without country rules: nothing early
		assert.deepEqual(
			earlyGeoGates({ access_list: list(A), locations: [location({ access_list: undefined })] }),
			[],
		);
		assert.deepEqual(earlyGeoGates({ access_list: list(A), locations: [location({ access_list: list() })] }), []);
	});

	it("leaves out disabled locations and locations that serve only the ACME challenge", () => {
		const open = { access_list: undefined };
		assert.deepEqual(
			earlyGeoGates({
				access_list: list(A),
				locations: [
					location({ ...open, npmpro_enabled: false }),
					location({ ...open, npmpro_enabled: 0 }),
					location({ ...open, path: "/.well-known/acme-challenge/", location_type: "^~ " }),
					location({ ...open, path: "/.well-known/acme-challenge/token", location_type: "= " }),
				],
			}),
			[A],
		);
		// a regular expression can match other paths: it counts
		assert.deepEqual(
			earlyGeoGates({
				access_list: list(A),
				locations: [location({ ...open, path: "/.well-known/acme-challenge/|/admin", location_type: "~ " })],
			}),
			[],
		);
	});

	it("is empty when custom nginx config adds location blocks NPMpro cannot see", () => {
		const base = { access_list: list(A), locations: [location({ access_list: list(A) })] };
		assert.deepEqual(earlyGeoGates({ ...base, advanced_config: "location /api {\n  return 200;\n}" }), []);
		assert.deepEqual(earlyGeoGates({ ...base, npmpro_location_config: "add_header X a; location /n { }" }), []);
		assert.deepEqual(
			earlyGeoGates({
				...base,
				locations: [location({ access_list: list(A), advanced_config: "location ~ \\.php$ { }" })],
			}),
			[],
		);
		// comments, header names and other words that contain "location" do not count
		assert.deepEqual(
			earlyGeoGates({
				...base,
				advanced_config: "# location /old {}\nproxy_hide_header Content-Location;\nset $my_location 1;",
			}),
			[A],
		);
	});

	it("returns plain id and drop pairs", () => {
		assert.deepEqual(earlyGeoGates({ access_list: list({ id: 7, drop: true, extra: 1 }) }), [
			{ id: 7, drop: true },
		]);
	});
});
