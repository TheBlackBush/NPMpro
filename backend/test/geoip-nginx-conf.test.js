import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { PRIVATE_RANGES, renderGeoipConf, renderGeoipLists } from "../lib/geoip/nginx-conf.js";

const VARIANT_ERROR = /variant/u;
const ID_ERROR = /id/u;

const list = (id, mode, unknown, countries) => ({
	id,
	npmpro_geo_mode: mode,
	npmpro_geo_unknown: unknown,
	countries,
});

describe("renderGeoipConf", () => {
	it("writes the database variant", () => {
		assert.equal(
			renderGeoipConf({ variant: "database", file: "/data/goaccess/geoip/dbip-country-lite.mmdb" }),
			"# GeoIP country database of the active provider (Settings, GeoIP), written by NPMpro\ngeoip_country /data/goaccess/geoip/dbip-country-lite.mmdb;\ngeo $npmpro_geo_db {\n  default 1;\n}\n",
		);
	});

	it("writes the custom variant", () => {
		assert.equal(
			renderGeoipConf({ variant: "custom" }),
			"# geoip_country comes from /data/custom_nginx (your own directive wins, Settings, GeoIP)\ngeo $npmpro_geo_db {\n  default 1;\n}\n",
		);
	});

	it("writes the off variant", () => {
		assert.equal(
			renderGeoipConf({ variant: "off" }),
			"# no usable GeoIP country database: country rules of access lists let every visitor pass (Settings, GeoIP)\ngeo $npmpro_geo_db {\n  default 0;\n}\n",
		);
	});

	it("refuses an unknown variant", () => {
		assert.throws(() => renderGeoipConf({ variant: "maxmind" }), VARIANT_ERROR);
		assert.throws(() => renderGeoipConf({}), VARIANT_ERROR);
	});

	it("refuses a path with a character outside the safe set", () => {
		assert.throws(() => renderGeoipConf({ variant: "database", file: "/data/a b.mmdb" }));
		assert.throws(() => renderGeoipConf({ variant: "database", file: "/data/a;b.mmdb" }));
		assert.throws(() => renderGeoipConf({ variant: "database" }));
	});
});

describe("first-start files", () => {
	const heredoc = async (name) => {
		const script = await readFile(
			path.join(import.meta.dirname, "../../rootfs/usr/local/bin/data-setup.sh"),
			"utf8",
		);
		const start = `> /data/npmpro/nginx/${name} <<'EOF'\n`;
		const from = script.indexOf(start);
		const to = script.indexOf("\nEOF\n", from);
		if (from < 0 || to < 0) throw new Error(`${name} heredoc not found`);
		return `${script.slice(from + start.length, to)}\n`;
	};

	it("data-setup.sh writes what the renderers write", async () => {
		assert.equal(await heredoc("geoip-lists.conf"), renderGeoipLists([]));
		assert.equal(await heredoc("geoip.conf"), renderGeoipConf({ variant: "off" }));
	});
});

describe("geoip-conf-check.sh", () => {
	const script = path.join(import.meta.dirname, "../../rootfs/usr/local/bin/geoip-conf-check.sh");
	const run = promisify(execFile);

	it("writes what the off renderer writes, by --off and for a lost database", async () => {
		const dir = await mkdtemp(path.join(os.tmpdir(), "geoip-check-"));
		try {
			const conf = path.join(dir, "geoip.conf");
			await run("sh", [script, "--off", conf]);
			assert.equal(await readFile(conf, "utf8"), renderGeoipConf({ variant: "off" }));
			await writeFile(conf, renderGeoipConf({ variant: "database", file: `${dir}/gone.mmdb` }));
			await run("sh", [script, conf], { env: { ...process.env, GEOIP_CHECK_DIR: dir } });
			assert.equal(await readFile(conf, "utf8"), renderGeoipConf({ variant: "off" }));
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("keeps the database variant for a real Country database", async () => {
		const dir = await mkdtemp(path.join(os.tmpdir(), "geoip-check-"));
		try {
			const file = path.join(dir, "country.mmdb");
			await cp(path.join(import.meta.dirname, "fixtures/GeoLite2-Country-Test.mmdb"), file);
			const conf = path.join(dir, "geoip.conf");
			const text = renderGeoipConf({ variant: "database", file });
			await writeFile(conf, text);
			await run("sh", [script, conf], { env: { ...process.env, GEOIP_CHECK_DIR: dir } });
			assert.equal(await readFile(conf, "utf8"), text);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

describe("renderGeoipLists", () => {
	it("refuses a list id that is not a positive integer", () => {
		for (const id of ["1\nx", "a", 0, -1, 1.5, undefined]) {
			assert.throws(() => renderGeoipLists([list(id, "allow", "auto", [])]), ID_ERROR);
		}
	});

	const privateGeo = `geo $npmpro_geo_private {\n  default 0;\n${PRIVATE_RANGES.map((r) => `  ${r} 1;\n`).join("")}}\n`;

	it("holds only the private geo without lists", () => {
		const text = renderGeoipLists([]);
		assert.ok(text.endsWith(privateGeo));
		assert.ok(text.startsWith("#"));
		assert.equal(text.includes("map "), false);
	});

	it("keeps the private geo for the rate limit map, also for a list that is off", () => {
		for (const lists of [[], [{ id: 1, npmpro_geo_mode: "off" }]]) {
			const text = renderGeoipLists(lists);
			assert.ok(text.includes("geo $npmpro_geo_private {\n  default 0;\n"));
			for (const range of PRIVATE_RANGES) assert.ok(text.includes(`  ${range} 1;\n`), range);
		}
	});

	it("writes an allow list with unknown auto as blocked", () => {
		const text = renderGeoipLists([list(3, "allow", "auto", ["DE", "FR"])]);
		assert.ok(
			text.endsWith(
				`${privateGeo}\n# access list 3: allow only these countries, unknown blocked\nmap "$npmpro_geo_db:$npmpro_geo_private:$geoip_country_code" $npmpro_geo_3 {\n  default 0;\n  "~^0:" 1;\n  "~^1:1:" 1;\n  "1:0:" 0;\n  "1:0:DE" 1;\n  "1:0:FR" 1;\n}\n# access list 3 before the Force HTTPS redirect: 1 refuses a blocked visitor on plain http\nmap "$npmpro_https_redirect:$npmpro_geo_3" $npmpro_geo_early_3 {\n  volatile;\n  default 0;\n  "1:0" 1;\n}\n`,
			),
		);
	});

	it("lets unknown pass on an allow list with pass", () => {
		const text = renderGeoipLists([list(1, "allow", "pass", ["DE"])]);
		assert.ok(text.includes("unknown passes"));
		assert.ok(text.includes('  "1:0:" 1;'));
	});

	it("writes a deny list with unknown auto as passing", () => {
		const text = renderGeoipLists([list(2, "deny", "auto", ["RU"])]);
		assert.ok(text.includes("# access list 2: block these countries, unknown passes"));
		assert.ok(text.includes("  default 1;"));
		assert.ok(text.includes('  "1:0:" 1;'));
		assert.ok(text.includes('  "1:0:RU" 0;'));
	});

	it("blocks unknown on a deny list with block", () => {
		const text = renderGeoipLists([list(2, "deny", "block", ["RU"])]);
		assert.ok(text.includes("block these countries, unknown blocked"));
		assert.ok(text.includes('  "1:0:" 0;'));
	});

	it("leaves out a list with mode off", () => {
		const text = renderGeoipLists([list(1, "off", "auto", ["DE"]), list(2, "allow", "auto", ["DE"])]);
		assert.equal(text.includes("npmpro_geo_1 "), false);
		assert.ok(text.includes("$npmpro_geo_2 {"));
	});

	it("deduplicates and sorts countries and skips invalid codes", () => {
		const text = renderGeoipLists([list(1, "allow", "auto", ["FR", "DE", "FR", "de", "XYZ", "AT"])]);
		const codes = [...text.matchAll(/"1:0:(?<code>[A-Za-z]+)" 1;/gu)].map((m) => m.groups.code);
		assert.deepEqual(codes, ["AT", "DE", "FR"]);
	});

	it("writes the lists in id order", () => {
		const text = renderGeoipLists([list(10, "allow", "auto", []), list(2, "deny", "auto", [])]);
		assert.ok(text.indexOf("$npmpro_geo_2 {") < text.indexOf("$npmpro_geo_10 {"));
	});

	// looks a key up in one map of the text the way nginx does for these maps: exact keys, else the default
	const early = (text, id, key) => {
		const head = `$npmpro_geo_early_${id} {\n`;
		const body = text.slice(text.indexOf(head) + head.length, text.indexOf("}", text.indexOf(head)));
		const lines = body
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean);
		const exact = lines.find((line) => line.startsWith(`"${key}" `));
		return (exact ?? lines.find((line) => line.startsWith("default "))).split(" ")[1].replace(";", "");
	};

	it("writes the early variable of every list with a mode: 1 only for a redirected request of a blocked visitor", () => {
		const text = renderGeoipLists([list(4, "deny", "auto", ["RU"]), list(5, "off", "auto", ["DE"])]);
		assert.ok(text.includes('map "$npmpro_https_redirect:$npmpro_geo_4" $npmpro_geo_early_4 {'));
		assert.equal(text.includes("npmpro_geo_early_5"), false);
		// the early map is re-read on every use (the internal fetch of the denied page), the list map is not
		assert.ok(text.includes("$npmpro_geo_early_4 {\n  volatile;\n"));
		assert.equal(text.includes("$npmpro_geo_4 {\n  volatile;"), false);
		// redirect:list -> early; https or ACME (redirect 0) and a passing visitor (list 1) give 0
		assert.equal(early(text, 4, "1:0"), "1");
		assert.equal(early(text, 4, "1:1"), "0");
		assert.equal(early(text, 4, "0:0"), "0");
		assert.equal(early(text, 4, "0:1"), "0");
	});
});
