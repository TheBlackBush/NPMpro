import { rooted } from "../paths.js";

// the four nginx logs are files; `backend` is the backend's own log, kept in memory (lib/logs/backend-ring.js)
const SOURCES = ["access", "error", "stream", "tls", "backend"];
const LOG_FILES = {
	access: rooted("/data/nginx/logs/access.log"),
	error: rooted("/data/nginx/logs/error.log"),
	stream: rooted("/data/nginx/logs/stream.log"),
	tls: rooted("/data/nginx/logs/tls.log"),
};

/**
 * Which sources the effective settings write right now (not whether the file exists): the access log is written
 * with Write log files or traffic statistics, the error and stream logs with Write log files, the TLS log with
 * Write log files and the TLS handshake log.
 *
 * @param   {Object}   settings
 * @param   {boolean}  settings.writeLogFiles
 * @param   {boolean}  settings.tlsHandshakeLog
 * @param   {boolean}  settings.trafficEnabled
 * @returns {Array<{id: string, available: boolean, reason?: string}>}
 */
const sourceStates = ({ writeLogFiles, tlsHandshakeLog, trafficEnabled }) => {
	const off = (id, reason) => ({ id, available: false, reason });
	const on = (id) => ({ id, available: true });
	const filesOrOff = (id) => (writeLogFiles ? on(id) : off(id, "files-off"));
	const tls = () => {
		if (!writeLogFiles) {
			return off("tls", "files-off");
		}
		return tlsHandshakeLog ? on("tls") : off("tls", "tls-off");
	};
	return [
		writeLogFiles || trafficEnabled ? on("access") : off("access", "access-off"),
		filesOrOff("error"),
		filesOrOff("stream"),
		tls(),
	];
};

/** The backend source is always available: it needs no setting and has no file to rotate. */
const BACKEND_STATE = Object.freeze({ id: "backend", available: true });

export { BACKEND_STATE, LOG_FILES, SOURCES, sourceStates };
