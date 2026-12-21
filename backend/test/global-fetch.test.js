import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http2 from "node:http2";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { getGlobalDispatcher, setGlobalDispatcher } from "undici";
import { keepGlobalFetchOnHttp1 } from "../lib/global-fetch.js";
import { clientPemFiles, opensslMissing } from "./support/tls-files.js";

describe("global fetch on HTTP/1.1", { skip: opensslMissing }, () => {
	let dir;
	let server;
	let url;
	let previous;

	before(async () => {
		previous = getGlobalDispatcher();
		dir = mkdtempSync(path.join(tmpdir(), "global-fetch-"));
		const files = clientPemFiles(dir);
		const key = readFileSync(files.key);
		const cert = readFileSync(files.crt);
		// a TLS server that offers h2 and http/1.1 through ALPN, and tells which one the request used
		server = http2.createSecureServer({ key, cert, allowHTTP1: true }, (request, response) => {
			response.end(request.httpVersion);
		});
		await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
		url = `https://127.0.0.1:${server.address().port}/`;
	});

	after(async () => {
		setGlobalDispatcher(previous);
		rmSync(dir, { recursive: true, force: true });
		await new Promise((resolve) => server.close(resolve));
	});

	it("uses HTTP/1.1 against a server that offers HTTP/2", async () => {
		keepGlobalFetchOnHttp1();
		const previousTls = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
		process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
		try {
			const answer = await fetch(url);
			assert.equal(await answer.text(), "1.1");
		} finally {
			if (previousTls === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
			else process.env.NODE_TLS_REJECT_UNAUTHORIZED = previousTls;
		}
	});
});
