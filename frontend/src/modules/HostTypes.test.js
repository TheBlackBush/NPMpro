import assert from "node:assert/strict";
import { it } from "node:test";
import {
	certificateInvalidations,
	deleteInvalidations,
	dnsRecordInvalidations,
	HOST_TYPES,
	saveErrorInvalidations,
	saveInvalidations,
	toggleInvalidations,
} from "./HostTypes.js";

// a host's save, enable, disable and delete change its record rows: the plan, the Dynamic DNS list and its status
const records = [["dns-plan"], ["ddns-records"], ["ddns-status"]];

it("refreshes the list, the host and its DNS records after an enable or disable", () => {
	assert.deepEqual(toggleInvalidations("dead", 4), [
		["dead-hosts"],
		["dead-host", 4],
		["dns-check-hosts"],
		...records,
	]);
	assert.deepEqual(toggleInvalidations("redirection", 4), [
		["redirection-hosts"],
		["redirection-host", 4],
		["dns-check-hosts"],
		...records,
	]);
	assert.deepEqual(toggleInvalidations("stream", 4), [["streams"], ["stream", 4]]);
	assert.deepEqual(toggleInvalidations("proxy", 4), [
		["proxy-hosts"],
		["proxy-host", 4],
		["dns-check-hosts"],
		...records,
	]);
});

it("refreshes the certificates, the DNS checks and records and the Keep updated suggestions after a delete, and for a proxy host the access lists", () => {
	assert.deepEqual(deleteInvalidations("dead", 4), [
		["dead-hosts"],
		["dead-host", 4],
		["dns-check-hosts"],
		...records,
		["certificates"],
		["ddns-suggestions"],
	]);
	assert.deepEqual(deleteInvalidations("redirection", 4), [
		["redirection-hosts"],
		["redirection-host", 4],
		["dns-check-hosts"],
		...records,
		["certificates"],
		["ddns-suggestions"],
	]);
	assert.deepEqual(deleteInvalidations("stream", 4), [["streams"], ["stream", 4], ["certificates"]]);
	assert.deepEqual(deleteInvalidations("proxy", 4), [
		["proxy-hosts"],
		["proxy-host", 4],
		["dns-check-hosts"],
		...records,
		["certificates"],
		["access-lists"],
		["ddns-suggestions"],
	]);
});

it("refreshes the host, its list, the audit log, the host report, the certificates, the suggestions and the DNS records after a save", () => {
	const common = [["audit-logs"], ["host-report"], ["certificates"]];
	const suggestions = ["ddns-suggestions"];
	const checks = ["dns-check-hosts"];
	assert.deepEqual(saveInvalidations("dead", 4), [
		["dead-host", 4],
		["dead-hosts"],
		...common,
		suggestions,
		checks,
		...records,
	]);
	assert.deepEqual(saveInvalidations("redirection", 4), [
		["redirection-host", 4],
		["redirection-hosts"],
		...common,
		suggestions,
		checks,
		...records,
	]);
	assert.deepEqual(saveInvalidations("stream", 4), [["stream", 4], ["streams"], ...common]);
	assert.deepEqual(saveInvalidations("proxy", 4), [
		["proxy-host", 4],
		["proxy-hosts"],
		...common,
		["access-lists"],
		suggestions,
		checks,
		...records,
	]);
});

it("names the list keys, expand lists, sections and help documents of each type", () => {
	assert.deepEqual(HOST_TYPES.dead.expand, ["owner", "certificate", "dns_records"]);
	assert.deepEqual(HOST_TYPES.redirection.expand, ["owner", "certificate", "dns_records"]);
	assert.deepEqual(HOST_TYPES.stream.expand, ["owner", "certificate"]);
	assert.deepEqual(HOST_TYPES.proxy.expand, ["owner", "access_lists", "certificate", "dns_records"]);
	assert.deepEqual(
		Object.values(HOST_TYPES).map(({ section, kind, help, noDirectory }) => [section, kind, help, noDirectory]),
		[
			["deadHosts", "dead_hosts", "DeadHosts", "dead-host.no-directory"],
			["redirectionHosts", "redirection_hosts", "RedirectionHosts", "redirection-host.no-directory"],
			["streams", "streams", "Streams", "stream.no-directory"],
			["proxyHosts", "proxy_hosts", "ProxyHosts", "proxy-host.no-directory"],
		],
	);
});

it("refreshes after a save whose reload failed as after a save, and nothing after a refused one", () => {
	const reloadFailed = { payload: { error: { message_i18n: "error.nginx-reload-after-save", saved_id: 9 } } };
	assert.deepEqual(saveErrorInvalidations("proxy", reloadFailed), saveInvalidations("proxy", 9));
	assert.deepEqual(saveErrorInvalidations("stream", reloadFailed), saveInvalidations("stream", 9));
	assert.deepEqual(saveErrorInvalidations("dead", { payload: { error: { message: "refused" } } }), []);
	assert.deepEqual(saveErrorInvalidations("dead", new Error("HTTP 502")), []);
});

it("refreshes the host, its list, the checks, the Dynamic DNS records and the audit log after a record action", () => {
	assert.deepEqual(dnsRecordInvalidations("proxy", 4), [
		["proxy-host", 4],
		["proxy-hosts"],
		["dns-check-hosts"],
		["ddns-records"],
		["ddns-status"],
		["dns-plan"],
		["audit-logs"],
	]);
});

it("refreshes the certificate list, every host list and the host report after a certificate change", () => {
	assert.deepEqual(certificateInvalidations, [
		["certificates"],
		["dead-hosts"],
		["redirection-hosts"],
		["streams"],
		["proxy-hosts"],
		["host-report"],
	]);
	for (const type of Object.values(HOST_TYPES)) assert.ok(certificateInvalidations.some(([k]) => k === type.listKey));
});
