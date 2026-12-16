// nginx cannot open a port that something else holds. Such a failed reload closes the unix socket it had already
// opened but leaves its file, and every later reload then fails on that file, even once the port is free.
import { lstat, rm } from "node:fs/promises";
import { connect } from "node:net";
import { nginx as logger } from "../logger.js";
import { rooted } from "./paths.js";
import utils from "./utils.js";

// "tcp 0 0 0.0.0.0:443 0.0.0.0:* LISTEN 77/node"; a process of another container or the host shows as "-"
const LISTENER = /^(?<protocol>tcp|udp)\S*\s+\d+\s+\d+\s+\S+:(?<port>\d+)\s+\S+\s+(?:LISTEN\s+)?(?<owner>\S.*)$/u;
const OWNER = /^(?<pid>\d+)\/(?<name>.*)$/u;
const REPEAT_MS = 30_000;
const NETSTAT_TIMEOUT_MS = 5000;

/** Whether a connection is refused: the file is there, its listener is gone (a served socket accepts) */
const refused = (file) =>
	new Promise((resolve) => {
		const socket = connect(file);
		socket.once("connect", () => {
			socket.destroy();
			resolve(false);
		});
		socket.once("error", (err) => resolve(err.code === "ECONNREFUSED"));
	});

/**
 * @param   {string}  file
 * @returns {Promise<boolean>}  whether a socket file without a listener was removed
 */
const removeStaleSocket = async (file) => {
	const stat = await lstat(file).catch(() => null);
	if (!stat?.isSocket() || !(await refused(file))) return false;
	await rm(file, { force: true });
	return true;
};

const runNetstat = () => utils.execFile("netstat", ["-ltunp"], { timeout: NETSTAT_TIMEOUT_MS });

/**
 * Who listens on the ports
 *
 * @param   {string[]}  ports
 * @param   {Function}  [netstat]  for the tests
 * @returns {Promise<string[]>}  such as "443/tcp: node (pid 77)"; empty when netstat fails
 */
const portHolders = async (ports, netstat = runNetstat) => {
	const found = new Set();
	for (const line of (await netstat().catch(() => "")).split("\n")) {
		const { protocol, port, owner } = LISTENER.exec(line.trim())?.groups ?? {};
		if (!ports.includes(port)) continue;
		const { pid, name } = OWNER.exec(owner)?.groups ?? {};
		found.add(`${port}/${protocol}: ${pid ? `${name} (pid ${pid})` : "a process outside this container"}`);
	}
	return [...found];
};

// the last port line logged
const last = { text: "", at: 0 };

/**
 * After a reload nginx refused, and before the next one: removes the socket file it left behind, so the next reload can
 * work, and logs who holds the HTTP and HTTPS ports (the same text at most every 30 seconds, as the startup retries).
 * Without a file left behind nginx serves the default site already: the ports are its own.
 *
 * @param {Object}    env        HTTP_PORT, HTTPS_PORT
 * @param {Function}  [netstat]  for the tests
 */
const recoverFromFailedReload = async (env, netstat = runNetstat) => {
	if (!(await removeStaleSocket(rooted("/run/nginx.sock")))) return;
	const holders = await portHolders([env.HTTP_PORT || "80", env.HTTPS_PORT || "443"], netstat);
	if (holders.length === 0) return;
	const text = holders.join(", ");
	if (text === last.text && Date.now() - last.at < REPEAT_MS) return;
	Object.assign(last, { text, at: Date.now() });
	logger.warn(`nginx could not open its ports, they are in use: ${text}`);
};

export { portHolders, recoverFromFailedReload, removeStaleSocket };
