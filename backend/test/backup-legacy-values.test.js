import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { it } from "node:test";
import { checkItemValues } from "../lib/backup/import-checks.js";
import {
	assertKnownResponseBuffering,
	hostsWithUnknownResponseBuffering,
	knownResponseBuffering,
	upgradeResponseBuffering,
} from "../lib/backup/legacy-values.js";
import { loadStageData } from "../lib/backup/restore-db.js";

const BUFFERING = "npmpro_proxy_response_buffering";
const UNKNOWN_HOST = /^data\/proxy_hosts\.json: proxy_host 4 has an unknown npmpro_proxy_response_buffering$/u;
const UNKNOWN_LOCATION = /^data\/proxy_hosts\.json: npmpro_location 9 has an unknown npmpro_proxy_response_buffering$/u;
const BAD_VALUES = [null, 2, "fast", "On_Auto", ""];

it("maps the old switch values of hosts and locations and leaves modes, unknown values and a missing column", () => {
	const rows = {
		proxy_host: [
			{ id: 1, [BUFFERING]: 1 },
			{ id: 2, [BUFFERING]: 0 },
			{ id: 3, [BUFFERING]: true },
			{ id: 4, [BUFFERING]: false },
			{ id: 5, [BUFFERING]: "1" },
			{ id: 6, [BUFFERING]: "0" },
			{ id: 7, [BUFFERING]: "ram_only_forced" },
			{ id: 8 },
			{ id: 9, [BUFFERING]: "fast" },
		],
		npmpro_location: [
			{ id: 9, proxy_host_id: 1, [BUFFERING]: 1 },
			{ id: 10, proxy_host_id: 1, [BUFFERING]: "off_forced" },
		],
		npmpro_proxy_host_access_list: [],
	};
	const out = upgradeResponseBuffering(rows);
	assert.deepEqual(
		out.proxy_host.map((row) => row[BUFFERING]),
		["off_auto", "on_auto", "off_auto", "on_auto", "off_auto", "on_auto", "ram_only_forced", undefined, "fast"],
	);
	assert.equal(Object.hasOwn(out.proxy_host[7], BUFFERING), false, "a backup without the column keeps it absent");
	assert.deepEqual(
		out.npmpro_location.map((row) => row[BUFFERING]),
		["off_auto", "off_forced"],
	);
	assert.equal(rows.proxy_host[0][BUFFERING], 1, "the input stays as it was");
	assert.equal(out.npmpro_proxy_host_access_list, rows.npmpro_proxy_host_access_list);
});

it("knows the six modes and a missing column, nothing else", () => {
	assert.equal(knownResponseBuffering({ id: 1 }), true);
	assert.equal(knownResponseBuffering({ id: 1, [BUFFERING]: "off_auto" }), true);
	for (const value of [...BAD_VALUES, 1, true]) {
		assert.equal(knownResponseBuffering({ id: 1, [BUFFERING]: value }), false, JSON.stringify(value));
	}
});

it("refuses a restore of a host or a location with an unknown value", () => {
	for (const value of BAD_VALUES) {
		assert.throws(
			() => assertKnownResponseBuffering({ proxy_hosts: { proxy_host: [{ id: 4, [BUFFERING]: value }] } }),
			(error) => error.code === "invalid-archive" && UNKNOWN_HOST.test(error.message),
			JSON.stringify(value),
		);
	}
	assert.throws(
		() =>
			assertKnownResponseBuffering({
				proxy_hosts: {
					proxy_host: [{ id: 1, [BUFFERING]: "on_auto" }],
					npmpro_location: [{ id: 9, proxy_host_id: 1, [BUFFERING]: "fast" }],
				},
			}),
		(error) => error.code === "invalid-archive" && UNKNOWN_LOCATION.test(error.message),
	);
	assertKnownResponseBuffering({ proxy_hosts: { proxy_host: [{ id: 1, [BUFFERING]: "on_forced" }, { id: 2 }] } });
	assertKnownResponseBuffering({ streams: { stream: [{ id: 1 }] } });
});

it("names the hosts a merge leaves out: by their own value or by one of their locations", () => {
	const data = {
		proxy_hosts: {
			proxy_host: [
				{ id: 1, [BUFFERING]: "on_auto" },
				{ id: 2, [BUFFERING]: "fast" },
				{ id: 3, [BUFFERING]: "off_auto" },
			],
			npmpro_location: [
				{ id: 7, proxy_host_id: 3, [BUFFERING]: null },
				{ id: 8, proxy_host_id: 1, [BUFFERING]: "ram_only_auto" },
			],
		},
	};
	assert.deepEqual(
		[...hostsWithUnknownResponseBuffering(data)].sort((a, b) => a.localeCompare(b)),
		["2", "3"],
	);
	assert.deepEqual([...hostsWithUnknownResponseBuffering({})], []);
});

it("loads an old proxy host backup with modes, which a merge's value check accepts, and keeps an unknown value", async () => {
	const stageDir = await mkdtemp(path.join(os.tmpdir(), "npmpro-legacy-values-"));
	try {
		await mkdir(path.join(stageDir, "data"));
		const host = {
			id: 1,
			domain_names: '["a.example.com"]',
			forward_host: "app",
			forward_port: 80,
			[BUFFERING]: 1,
		};
		const location = { id: 5, proxy_host_id: 1, path: "/x/", forward_host: "app", [BUFFERING]: 0 };
		const broken = {
			id: 2,
			domain_names: '["b.example.com"]',
			forward_host: "app",
			forward_port: 80,
			[BUFFERING]: 7,
		};
		await writeFile(
			path.join(stageDir, "data", "proxy_hosts.json"),
			JSON.stringify({ proxy_host: [host, broken], npmpro_location: [location] }),
		);
		// an unknown value does not refuse the load: the inspect of a backup serves restore and merge alike
		const data = await loadStageData(stageDir, ["proxy_hosts"]);
		assert.deepEqual(
			data.proxy_hosts.proxy_host.map((row) => row[BUFFERING]),
			["off_auto", 7],
		);
		assert.equal(data.proxy_hosts.npmpro_location[0][BUFFERING], "on_auto");
		const items = [
			{ key: "proxy_hosts:1", type: "proxy_hosts", id: 1, label: "item 1", action: "add", target: null },
		];
		await checkItemValues({ plan: { items }, data });
	} finally {
		await rm(stageDir, { recursive: true, force: true });
	}
});
