import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { lstat, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { after, afterEach, before, it } from "node:test";
import { startApi } from "./support/api.js";

const RELOAD_FAILED = /nginx reload failed with status/u;
let dir;
let api;
let internalNginx;
let portHolders;
let recoverFromFailedReload;
let removeStaleSocket;
const exists = async (file) => Boolean(await lstat(file).catch(() => null));

/** A socket file nobody listens on any more: its listener is killed, so it cannot remove the file */
const staleSocket = async (file) => {
	const child = spawn(process.execPath, [
		"-e",
		`require("node:net").createServer().listen(${JSON.stringify(file)}, () => console.log("up"))`,
	]);
	await once(child.stdout, "data");
	child.kill("SIGKILL");
	await once(child, "exit");
	if (!(await exists(file))) throw new Error("the socket file is gone with its listener");
};

before(async () => {
	dir = await mkdtemp(path.join(os.tmpdir(), "reload-"));
	// the modules read the test root when they load
	api = await startApi();
	({ default: internalNginx } = await import("../internal/nginx.js"));
	({ portHolders, recoverFromFailedReload, removeStaleSocket } = await import("../lib/reload-recovery.js"));
});
afterEach(() => {
	api.outside.control.check = null;
});
after(async () => {
	await api?.stop();
	await rm(dir, { recursive: true, force: true });
});

it("removes a socket file nobody listens on", async () => {
	const file = path.join(dir, "stale.sock");
	await staleSocket(file);
	assert.equal(await removeStaleSocket(file), true);
	assert.equal(await exists(file), false);
});

it("keeps a socket that is served, a missing one and a file that is no socket", async () => {
	const live = path.join(dir, "live.sock");
	const server = createServer().listen(live);
	await once(server, "listening");
	assert.equal(await removeStaleSocket(live), false);
	assert.equal(await exists(live), true);
	server.close();

	assert.equal(await removeStaleSocket(path.join(dir, "none.sock")), false);

	const plain = path.join(dir, "plain");
	await writeFile(plain, "x");
	assert.equal(await removeStaleSocket(plain), false);
	assert.equal(await exists(plain), true);
});

it("a failed reload removes the socket file it left, so the next one works", async () => {
	const file = path.join(api.root, "run/nginx.sock");
	await staleSocket(file);
	const { control } = api.outside;
	// like nginx: the reload fails without a message as long as the file is there
	control.check = () => (existsSync(file) ? "" : null);
	await assert.rejects(internalNginx.reload(), RELOAD_FAILED);
	assert.equal(await exists(file), false);
	await internalNginx.reload();
});

const NETSTAT = `Active Internet connections (only servers)
Proto Recv-Q Send-Q Local Address           Foreign Address         State       PID/Program name
tcp        0      0 0.0.0.0:443             0.0.0.0:*               LISTEN      77/node
tcp        0      0 0.0.0.0:443             0.0.0.0:*               LISTEN      77/node
tcp        0      0 :::80                   :::*                    LISTEN      -
tcp        0      0 0.0.0.0:8443            0.0.0.0:*               LISTEN      78/other
udp        0      0 0.0.0.0:443             0.0.0.0:*                           79/quic server
`;
it("names who holds the ports, without other ports", async () => {
	assert.deepEqual(await portHolders(["80", "443"], async () => NETSTAT), [
		"443/tcp: node (pid 77)",
		"80/tcp: a process outside this container",
		"443/udp: quic server (pid 79)",
	]);
});

it("names a holder without a name (a process that is ending) by its pid", async () => {
	const netstat = async () =>
		"tcp        0      0 0.0.0.0:443             0.0.0.0:*               LISTEN      752/\n";
	assert.deepEqual(await portHolders(["443"], netstat), ["443/tcp: a process (pid 752)"]);
});

it("a missing netstat names nobody", async () => {
	const netstat = () => Promise.reject(new Error("ENOENT"));
	assert.deepEqual(await portHolders(["443"], netstat), []);
});

it("a second reload waits for the recovery of a failed one", async () => {
	const file = path.join(api.root, "run/nginx.sock");
	await staleSocket(file);
	const { control } = api.outside;
	control.check = () => (existsSync(file) ? "" : null);
	const [first, second] = await Promise.allSettled([internalNginx.reload(), internalNginx.reload()]);
	assert.equal(first.status, "rejected");
	assert.equal(second.status, "fulfilled");
});

it("asks for the port holders only when the failed reload left its socket file", async () => {
	const file = path.join(api.root, "run/nginx.sock");
	const asked = [];
	const netstat = (...args) => {
		asked.push(args);
		return Promise.resolve(NETSTAT);
	};
	await recoverFromFailedReload({}, netstat);
	assert.equal(asked.length, 0);
	await staleSocket(file);
	await recoverFromFailedReload({}, netstat);
	assert.equal(asked.length, 1);
});
