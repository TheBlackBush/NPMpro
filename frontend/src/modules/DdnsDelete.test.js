import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { deleteChoice, deleteDoneToast, deleteFailure, failureActions, failureText } from "./DdnsDelete.js";

const cloudflare = { id: "cloudflare", label: "Cloudflare", removes: true };

describe("deleteChoice", () => {
	it("offers nothing for an alias", () => {
		assert.deepEqual(deleteChoice({ kind: "alias", origin: "created" }, cloudflare), {
			offered: false,
			ticked: false,
			textId: "ddns.delete.alias",
			values: {},
		});
	});
	it("offers nothing for a provider without a delete call", () => {
		const choice = deleteChoice(
			{ kind: "address", origin: "created" },
			{ id: "duckdns", label: "DuckDNS", removes: false },
		);
		assert.deepEqual(choice, {
			offered: false,
			ticked: false,
			textId: "ddns.delete.no-delete-call",
			values: { provider: "DuckDNS" },
		});
		assert.equal(deleteChoice({ kind: "address" }, undefined).offered, false);
		assert.equal(deleteChoice({ kind: "address", provider: "custom" }, undefined).values.provider, "custom");
	});
	it("ticks the box for a record NPMpro created, with the types and the date", () => {
		const base = { kind: "address", origin: "created", originOn: "2026-11-01T10:00:00.000Z" };
		for (const [ipVersion, types] of [
			["ipv4", "a"],
			["ipv6", "aaaa"],
			["both", "both"],
		]) {
			assert.deepEqual(deleteChoice({ ...base, ipVersion }, cloudflare), {
				offered: true,
				ticked: true,
				textId: "ddns.delete.created",
				values: { types, provider: "Cloudflare", date: "2026-11-01T10:00:00.000Z" },
			});
		}
		assert.equal(deleteChoice(base, cloudflare).values.types, "a");
	});
	it("uses a text without the date for a created record that has none", () => {
		for (const originOn of [undefined, null]) {
			assert.deepEqual(
				deleteChoice({ kind: "address", origin: "created", ipVersion: "ipv6", originOn }, cloudflare),
				{
					offered: true,
					ticked: true,
					textId: "ddns.delete.created-undated",
					values: { types: "aaaa", provider: "Cloudflare" },
				},
			);
		}
	});
	it("offers nothing while the providers load", () => {
		assert.deepEqual(deleteChoice({ kind: "address", origin: "created" }, undefined, true), {
			offered: false,
			ticked: false,
			textId: "ddns.delete.loading",
			values: {},
		});
	});
	it("says so when the providers could not be read, offering nothing", () => {
		assert.deepEqual(deleteChoice({ kind: "address", origin: "created" }, undefined, false, true), {
			offered: false,
			ticked: false,
			textId: "ddns.delete.providers-failed",
			values: {},
		});
		// an alias says its own reason, whatever the providers did
		assert.equal(deleteChoice({ kind: "alias" }, undefined, false, true).textId, "ddns.delete.alias");
	});
	it("leaves the box unticked for an adopted record and an unknown creator", () => {
		for (const origin of ["adopted", null, undefined]) {
			assert.deepEqual(deleteChoice({ kind: "address", origin }, cloudflare), {
				offered: true,
				ticked: false,
				textId: "ddns.delete.not-created",
				values: { provider: "Cloudflare" },
			});
		}
	});
});

describe("deleteFailure", () => {
	const answer = (key) => ({
		payload: { error: { message_i18n: key, message_values: { message: "boom", provider: "Cloudflare" } } },
	});
	it("reads both keys", () => {
		assert.deepEqual(deleteFailure(answer("error.ddns-delete-failed")), {
			kind: "failed",
			message: "boom",
			provider: "Cloudflare",
		});
		assert.deepEqual(deleteFailure(answer("error.ddns-delete-changed")), {
			kind: "changed",
			message: "boom",
			provider: "Cloudflare",
		});
		assert.deepEqual(deleteFailure({ payload: { error: { message_i18n: "error.ddns-delete-failed" } } }), {
			kind: "failed",
			message: undefined,
			provider: undefined,
		});
	});
	it("reads the failures NPMpro names itself as failed, with their own text", () => {
		for (const key of ["error.ddns-delete-credential", "error.ddns-delete-not-finished"]) {
			assert.deepEqual(deleteFailure(answer(key)), {
				kind: "failed",
				message: "boom",
				provider: "Cloudflare",
				messageId: key,
			});
		}
	});
	it("gives null for another error and for a network error", () => {
		assert.equal(deleteFailure(answer("error.ddns-delete-alias")), null);
		assert.equal(deleteFailure(new Error("HTTP 502")), null);
		assert.equal(deleteFailure(undefined), null);
	});
});

describe("failureActions", () => {
	it("offers Try again only when the provider failed, never for another value there", () => {
		assert.deepEqual(failureActions({ kind: "failed" }), ["forget", "retry"]);
		assert.deepEqual(failureActions({ kind: "changed" }), ["forget"]);
		assert.deepEqual(failureActions(null), []);
	});
});

describe("failureText", () => {
	it("names the provider and its message, a failure of its own, or the changed value", () => {
		assert.deepEqual(failureText({ kind: "failed", message: "boom", provider: "Cloudflare" }), {
			id: "ddns.delete.failed",
			values: { provider: "Cloudflare", message: "boom" },
		});
		assert.deepEqual(failureText({ kind: "failed", provider: "Cloudflare" }).values.message, "");
		assert.deepEqual(failureText({ kind: "failed", messageId: "error.ddns-delete-credential" }), {
			id: "error.ddns-delete-credential",
			values: {},
		});
		assert.deepEqual(failureText({ kind: "changed", message: "x" }), { id: "ddns.delete.changed", values: {} });
	});
});

describe("deleteDoneToast", () => {
	it("says deleted at the provider only when something was deleted there", () => {
		assert.equal(
			deleteDoneToast(true, { atProvider: { results: [{ type: "A", outcome: "gone" }] } }),
			"at-provider",
		);
		assert.equal(deleteDoneToast(true, { atProvider: { results: [] } }), "plain");
		assert.equal(deleteDoneToast(true, {}), "plain");
		assert.equal(deleteDoneToast(false, { atProvider: { results: [{ type: "A", outcome: "gone" }] } }), "plain");
	});
});
