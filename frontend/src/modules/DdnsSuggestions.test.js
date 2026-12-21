import assert from "node:assert/strict";
import { it } from "node:test";
import {
	filterSuggestions,
	keepAllCredentials,
	keepAllIpVersions,
	keepAllOutcome,
	keepAllPayload,
	recordPrefill,
	SEARCH_FROM,
	suggestionsFor,
} from "./DdnsSuggestions.js";

const A = { name: "a.example.com", zone: "example.com", dnsCredentialId: 1, credentialName: "Main" };
const B = { name: "b.example.com", zone: "example.com", dnsCredentialId: 2, credentialName: "Other" };

it("picks the suggestions of a host's names, without case, in the host's order", () => {
	assert.deepEqual(suggestionsFor(["B.Example.com", "x.org", "a.example.com"], [A, B]), [B, A]);
});

it("picks each suggestion once and nothing for an empty or missing list", () => {
	assert.deepEqual(suggestionsFor(["a.example.com", "A.EXAMPLE.COM"], [A]), [A]);
	assert.deepEqual(suggestionsFor([], [A]), []);
	assert.deepEqual(suggestionsFor(undefined, [A]), []);
	assert.deepEqual(suggestionsFor(["a.example.com"], undefined), []);
});

it("filters by host name or credential name, without case", () => {
	assert.deepEqual(filterSuggestions([A, B], "B.EXAMPLE"), [B]);
	assert.deepEqual(filterSuggestions([A, B], " other "), [B]);
	assert.deepEqual(filterSuggestions([A, B], "example.com"), [A, B]);
	assert.deepEqual(filterSuggestions([A, B], "nothing"), []);
});

it("keeps every suggestion for an empty text and tolerates a missing list", () => {
	assert.deepEqual(filterSuggestions([A, B], ""), [A, B]);
	assert.deepEqual(filterSuggestions([A, B], undefined), [A, B]);
	assert.deepEqual(filterSuggestions(undefined, "a"), []);
	assert.deepEqual(filterSuggestions([{ name: "c.org" }], "main"), []);
});

it("shows the search field from nine suggestions", () => {
	assert.equal(SEARCH_FROM, 9);
});

it("prefills the record window with the name and the credential", () => {
	assert.deepEqual(recordPrefill(B), { name: "b.example.com", credentialId: 2 });
});

const C = { name: "c.example.com", zone: "example.com", dnsCredentialId: 3, credentialName: "Third" };
const ALL = ["ipv4", "ipv6", "both"];
const CREDENTIALS = [
	{ id: 1, provider: "cloudflare" },
	{ id: 2, provider: "gandi" },
	{ id: 3, provider: "namecheap" },
];
const PROVIDERS = [
	{ id: "cloudflare", credentialProvider: "cloudflare" },
	{ id: "gandi", credentialProvider: "gandi" },
	{ id: "namecheap", credentialProvider: "namecheap", ipv6: false },
	{ id: "noip", credentialProvider: "noip", ipv6Alone: false },
];

it("counts the rows per credential, by credential name", () => {
	const again = { ...A, name: "z.example.com" };
	assert.deepEqual(keepAllCredentials([B, A, again]), [
		{ credentialId: 1, name: "Main", count: 2 },
		{ credentialId: 2, name: "Other", count: 1 },
	]);
	assert.deepEqual(keepAllCredentials([]), []);
	assert.deepEqual(keepAllCredentials(undefined), []);
});

it("offers the IP versions every credential's provider takes, IPv4 first", () => {
	assert.deepEqual(keepAllIpVersions([A, B], CREDENTIALS, PROVIDERS), ALL);
	assert.deepEqual(keepAllIpVersions([A, C], CREDENTIALS, PROVIDERS), ["ipv4"]);
	assert.deepEqual(keepAllIpVersions([A], [{ id: 1, provider: "noip" }], PROVIDERS), ["ipv4", "both"]);
});

it("offers IPv4 alone while the credentials or providers are not known", () => {
	assert.deepEqual(keepAllIpVersions([A], undefined, PROVIDERS), ["ipv4"]);
	assert.deepEqual(keepAllIpVersions([A], CREDENTIALS, undefined), ["ipv4"]);
	assert.deepEqual(keepAllIpVersions([A], [{ id: 1, provider: "unknown" }], PROVIDERS), ["ipv4"]);
	assert.deepEqual(keepAllIpVersions([], CREDENTIALS, PROVIDERS), ALL);
});

it("builds the request from the rows' names", () => {
	assert.deepEqual(keepAllPayload([A, B], "both"), { names: ["a.example.com", "b.example.com"], ipVersion: "both" });
});

it("sums the answer: records added, the failed names with their messages, the skipped count", () => {
	assert.deepEqual(
		keepAllOutcome({
			created: [{ id: 1, name: "a.example.com" }],
			failed: [{ name: "b.example.com", message: "taken" }],
			skipped: ["c.example.com", "d.example.com"],
		}),
		{ added: 1, failed: [{ name: "b.example.com", message: "taken" }], skipped: 2 },
	);
	assert.deepEqual(keepAllOutcome({}), { added: 0, failed: [], skipped: 0 });
	assert.deepEqual(keepAllOutcome(undefined), { added: 0, failed: [], skipped: 0 });
});
