import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

// A session cookie that expires ends its stream with `session` (reconnect true): the cookie's own expiry, which
// the API tests cannot shorten (a sign-in lasts an hour).

const CLOSED_SESSION = /event: closed\ndata: \{"reason":"session","reconnect":true\}/u;
let api;
before(async () => {
	api = await startApi({ env: { LOGROTATE: "true", NPMPRO_TEST_LOG_LIMITS: JSON.stringify({ recheckMs: 300 }) } });
	await api.admin();
});
after(async () => {
	const { resetLiveLog } = await import("../internal/live-log.js");
	resetLiveLog();
	await api?.stop();
});

const fakeRes = () => {
	const res = new EventEmitter();
	res.chunks = [];
	res.destroyed = false;
	res.writeHead = () => {};
	res.write = (chunk) => {
		res.chunks.push(chunk);
		return true;
	};
	res.end = () => {
		res.emit("close");
	};
	return res;
};

it("closes the stream with session and reconnect when the cookie token expires", async () => {
	const { default: internalLiveLog } = await import("../internal/live-log.js");
	const { default: Access } = await import("../lib/access.js");
	const { default: TokenModel } = await import("../models/token.js");
	const { COOKIE } = await import("../lib/express/jwt-decode.js");
	const user = await api.db("user").where({ email: "admin@example.com" }).first();
	const { token } = TokenModel().create({
		iss: "api",
		attrs: { id: user.id },
		scope: ["user"],
		expiresIn: "1s",
	});
	const access = new Access(token);
	await access.load();
	const res = fakeRes();
	const req = { get: () => undefined, signedCookies: { [COOKIE]: token } };
	await internalLiveLog.openStream(access, { req, res, query: { source: "access", history: "0" } });
	const deadline = Date.now() + 4000;
	while (!res.chunks.join("").includes("event: closed") && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	assert.match(res.chunks.join(""), CLOSED_SESSION);
});
