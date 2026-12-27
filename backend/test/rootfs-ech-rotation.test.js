import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);
const BIN = new URL("../../rootfs/usr/local/bin/", import.meta.url);

let dir;
let ech;
let env;

// the two scripts with /data/tls/ech in a temp folder; bssl, hexdump (counts up) and curl are fakes, curl notes what a reload would find
beforeEach(async () => {
	dir = await mkdtemp(path.join(os.tmpdir(), "ech-rotation-"));
	ech = path.join(dir, "ech");
	await mkdir(ech);
	const script = async (name, text) => {
		await writeFile(path.join(dir, name), text);
		await chmod(path.join(dir, name), 0o755);
	};
	// every rename, copy and removal is followed by a look at what a reload would find at that moment
	for (const name of ["mv", "cp", "rm"]) {
		await script(name, `#!/bin/sh\n/bin/${name} "$@"\n${missing()}\n`);
	}
	for (const name of ["ech.sh", "cron-ech.sh"]) {
		const text = await readFile(new URL(name, BIN), "utf8");
		await script(name, text.replaceAll("/tmp/", `${dir}/`).replaceAll("/data/tls/ech", ech));
	}
	await script(
		"bssl",
		`#!/bin/sh\nwhile [ $# -gt 0 ]; do case "$1" in -out-ech-config-list | -out-private-key) echo "$$" > "$2" ;; esac; shift; done\n`,
	);
	await script("hexdump", `#!/bin/sh\nprintf x >> '${dir}/count'\nwc -c < '${dir}/count' | tr -d ' \\n'\n`);
	await script("curl", `#!/bin/sh\n${missing()}\necho reload >> '${dir}/reloads'\n`);
	await writeFile(path.join(ech, "config-ids.json"), '{"current":[],"previous":[]}');
	await writeFile(path.join(ech, "nginx.conf"), "");
	env = { PATH: `${dir}:${process.env.PATH}` };
});

afterEach(() => rm(dir, { recursive: true, force: true }));

// shell: notes every key file nginx.conf names that is not there
const missing = () =>
	`sed -n 's|^ssl_ech_file \\(.*\\);$|\\1|p' '${ech}/nginx.conf' | while read -r f; do [ -s "$f" ] || echo "$f" >> '${dir}/missing'; done`;
const hook = (text) => writeFile(path.join(ech, "cron.sh"), `#!/bin/sh\n${text}\n`);
const rotate = (...args) => run(path.join(dir, "cron-ech.sh"), args, { env });
const keys = async () => (await readdir(ech)).filter((name) => name.endsWith(".ech")).sort();
const key = (name) => readFile(path.join(ech, name), "utf8");
const lines = async (name) => {
	try {
		return (await readFile(path.join(dir, name), "utf8")).trim().split("\n");
	} catch {
		return [];
	}
};

it("keeps the keys nginx.conf names on disk while the hook runs, and turns the new key live after it", async () => {
	await hook(`ech.sh example.com main\n${missing()}`);
	await rotate();
	assert.deepEqual(await keys(), ["main-current.ech"]);
	const first = await key("main-current.ech");

	await rotate();
	assert.deepEqual(await keys(), ["main-current.ech", "main-previous.ech"]);
	assert.equal(await key("main-previous.ech"), first);
	const second = await key("main-current.ech");
	assert.notEqual(second, first);

	await rotate();
	assert.equal(await key("main-previous.ech"), second);
	assert.deepEqual(await lines("missing"), []);
	assert.equal((await lines("reloads")).length, 3);
	assert.equal(
		await readFile(path.join(ech, "nginx.conf"), "utf8"),
		`ssl_ech_file ${ech}/main-current.ech;\nssl_ech_file ${ech}/main-previous.ech;\n`,
	);
	const ids = JSON.parse(await readFile(path.join(ech, "config-ids.json"), "utf8"));
	assert.equal(ids.current.length, 1);
	assert.equal(ids.previous.length, 2);
	assert.deepEqual(ids.new, []);
});

it("keeps the published key and its id when the hook makes no new one", async () => {
	await hook("ech.sh example.com main");
	await rotate();
	const published = await key("main-current.ech");
	const ids = await readFile(path.join(ech, "config-ids.json"), "utf8");
	await hook("exit 1");
	for (let round = 0; round < 3; round += 1) await rotate();
	assert.deepEqual(await keys(), ["main-current.ech"]);
	assert.equal(await key("main-current.ech"), published);
	assert.deepEqual(JSON.parse(await readFile(path.join(ech, "config-ids.json"), "utf8")), JSON.parse(ids));
});

it("turns a key live that an interrupted run left behind, since it can be published already", async () => {
	await hook("ech.sh example.com main");
	await rotate();
	await run(path.join(dir, "ech.sh"), ["example.com", "main"], { env });
	const left = await key("main-new.ech");
	await hook("exit 1");
	await rotate();
	assert.equal(await key("main-current.ech"), left);
	assert.deepEqual(await keys(), ["main-current.ech", "main-previous.ech"]);
});

it("never turns a half-written key live", async () => {
	await hook("ech.sh example.com main");
	await rotate();
	const published = await key("main-current.ech");
	await writeFile(path.join(dir, "openssl"), "#!/bin/sh\nexit 1\n");
	await chmod(path.join(dir, "openssl"), 0o755);
	await rotate();
	assert.deepEqual(await keys(), ["main-current.ech"]);
	assert.equal(await key("main-current.ech"), published);
});

it("keeps the id of a key that got no new one, so no other key takes it", async () => {
	await hook("ech.sh example.com one\nech.sh example.org two");
	await rotate();
	const [, two] = JSON.parse(await readFile(path.join(ech, "config-ids.json"), "utf8")).current;
	await hook("ech.sh example.com one");
	for (let round = 0; round < 3; round += 1) await rotate();
	const ids = JSON.parse(await readFile(path.join(ech, "config-ids.json"), "utf8"));
	assert.ok([...ids.current, ...ids.previous].includes(two));
	assert.ok((await keys()).includes("two-current.ech"));
});

it("does not reload at the container start, and an emptied hook turns ECH off", async () => {
	await hook("ech.sh example.com main");
	await rotate("start");
	assert.deepEqual(await keys(), ["main-current.ech"]);
	assert.deepEqual(await lines("reloads"), []);

	await writeFile(path.join(ech, "cron.sh"), "");
	await rotate();
	assert.deepEqual(await keys(), []);
	assert.equal(await readFile(path.join(ech, "nginx.conf"), "utf8"), "");
	assert.deepEqual(await lines("missing"), []);
});

it("launch.sh rotates through cron-ech.sh, without a copy of the steps", async () => {
	const text = await readFile(new URL("launch.sh", BIN), "utf8");
	assert.ok(text.includes("\ncron-ech.sh start\n"));
	assert.ok(!text.includes("-previous.ech"));
});
