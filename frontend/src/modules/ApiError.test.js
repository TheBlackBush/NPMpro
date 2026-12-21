import assert from "node:assert/strict";
import { it } from "node:test";
import { formatApiError, networkError, reloadFailedAfterChange, savedOf } from "./ApiError.js";

const messages = { "error.known": "Translated text" };
const has = (id) => id in messages;
const fmt = (id) => messages[id];

it("uses message_i18n when a translation exists", () => {
	const err = { message: "Plain", payload: { error: { message: "Plain", message_i18n: "error.known" } } };
	assert.deepEqual(formatApiError(err, has, fmt), { message: "Translated text", output: null });
});

it("shows plain backend messages as text", () => {
	const err = { message: "Host is already enabled", payload: { error: { message: "Host is already enabled" } } };
	assert.equal(formatApiError(err, has, fmt).message, "Host is already enabled");
});

it("falls back to the plain message when message_i18n has no translation", () => {
	const err = { message: "x", payload: { error: { message: "Readable", message_i18n: "error.unknown" } } };
	assert.equal(formatApiError(err, has, fmt).message, "Readable");
});

it("returns command output separately", () => {
	const err = {
		message: "Internal Error",
		payload: { error: { message: "Internal Error", output: "certbot said no" } },
	};
	assert.deepEqual(formatApiError(err, has, fmt), { message: "Internal Error", output: "certbot said no" });
});

it("handles non API errors", () => {
	assert.equal(formatApiError(new Error("Network down"), has, fmt).message, "Network down");
	assert.equal(formatApiError(null, has, fmt).message, "");
});

it("translates client side errors that carry a translation id", () => {
	assert.equal(formatApiError(new Error("error.known"), has, fmt).message, "Translated text");
	assert.equal(formatApiError(new Error("Network down"), has, fmt).message, "Network down");
});

it("formats a bare HTTP status fallback as a generic request failure", () => {
	const msgs = (id, values) => (id === "error.request-failed" ? `Request failed (HTTP ${values.status})` : id);
	assert.equal(formatApiError(new Error("HTTP 502"), () => false, msgs).message, "Request failed (HTTP 502)");
});

it("passes the values of a translated message", () => {
	const values = { port: 443 };
	const err = { payload: { error: { message: "x", message_i18n: "error.known", message_values: values } } };
	let seen;
	formatApiError(err, has, (id, given) => {
		seen = given;
		return messages[id];
	});
	assert.deepEqual(seen, values);
});

it("reads the row a failed reload saved anyway", () => {
	assert.deepEqual(savedOf({ payload: { error: { saved_id: 7, saved_certificate_id: 3 } } }), {
		id: 7,
		certificateId: 3,
	});
	assert.deepEqual(savedOf({ payload: { error: { saved_id: 7 } } }), { id: 7, certificateId: undefined });
	assert.equal(savedOf({ payload: { error: { message: "x" } } }), null);
	assert.equal(savedOf({ payload: { error: { saved_id: "7" } } }), null);
	assert.equal(savedOf(new Error("x")), null);
	assert.equal(savedOf(null), null);
});

it("tells an error whose change is stored although nginx did not reload from a refused one", () => {
	const answer = (error) => ({ payload: { error } });
	assert.equal(reloadFailedAfterChange(answer({ message_i18n: "error.nginx-reload-after-change" })), true);
	assert.equal(reloadFailedAfterChange(answer({ message_i18n: "error.nginx-reload-after-save", saved_id: 4 })), true);
	assert.equal(reloadFailedAfterChange(answer({ message_i18n: "error.not-found" })), false);
	assert.equal(reloadFailedAfterChange(answer({ message: "x" })), false);
	assert.equal(reloadFailedAfterChange(new Error("HTTP 500")), false);
	assert.equal(reloadFailedAfterChange(null), false);
});

it("shows the status of a request the client built an error for", () => {
	const format = (id, values) => (id === "error.request-failed" ? `Request failed (HTTP ${values.status})` : id);
	const err = {
		payload: {
			error: { message: "HTTP 502", message_i18n: "error.request-failed", message_values: { status: 502 } },
		},
	};
	assert.equal(formatApiError(err, () => true, format).message, "Request failed (HTTP 502)");
});

const netFmt = (id) => (id === "error.network" ? "Cannot reach NPMpro" : id);

it("shows a translated text for a fetch that never reached the server", () => {
	for (const text of ["Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed"]) {
		assert.equal(
			formatApiError(new TypeError(text), (id) => id === "error.network", netFmt).message,
			"Cannot reach NPMpro",
		);
	}
});

it("keeps the own text of a TypeError that is a bug", () => {
	const err = new TypeError("Cannot read properties of undefined (reading 'x')");
	assert.equal(formatApiError(err, (id) => id === "error.network", netFmt).message, err.message);
	assert.equal(formatApiError(new Error("Failed to fetch"), () => false, netFmt).message, "Failed to fetch");
});

it("formats the error of a failed upload as the network text", () => {
	assert.equal(formatApiError(networkError(), (id) => id === "error.network", netFmt).message, "Cannot reach NPMpro");
});
