import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, it } from "node:test";
import { renderRateLimit } from "../lib/rate-limit.js";

// one test of a disabled location for the rendered locations and their rate limit (M2): a location that is rendered
// is limited, a location that is skipped gets no zone, whatever form the stored flag has

let internalNginx;

before(async () => {
	const dir = await mkdtemp(path.join(tmpdir(), "location-off-"));
	// the internal modules open the database and write keys under /data when they load
	process.env.NPMPRO_TEST_ROOT = path.join(dir, "root");
	await mkdir(path.join(dir, "root/data/npmpro"), { recursive: true });
	internalNginx = (await import("../internal/nginx.js")).default;
});

const location = (flag) => ({
	path: "/app",
	forward_scheme: "http",
	forward_host: "127.0.0.1",
	forward_port: 8080,
	...(flag === undefined ? {} : { npmpro_enabled: flag }),
});

it("skips a location in the render and in the rate limit for the same stored flags", async () => {
	for (const [flag, rendered] of [
		[undefined, true],
		[null, true],
		[true, true],
		[1, true],
		[false, false],
		[0, false],
		["0", false],
		["false", false],
	]) {
		const host = { id: 7, npmpro_rate_limit_enabled: true, locations: [location(flag)] };
		const text = await internalNginx.renderLocations(structuredClone(host));
		const upstreams = await internalNginx.renderUpstreams(structuredClone({ ...host, forward_scheme: "http" }));
		const limited = renderRateLimit("proxy_host", structuredClone(host)).locations[0] !== null;
		assert.equal(text.includes(`location "/app"`), rendered, `render, flag ${JSON.stringify(flag)}`);
		assert.equal(upstreams.includes("upstream_7_location_0"), rendered, `upstream, flag ${JSON.stringify(flag)}`);
		assert.equal(limited, rendered, `rate limit, flag ${JSON.stringify(flag)}`);
	}
});
