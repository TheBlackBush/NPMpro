import assert from "node:assert/strict";
import { it } from "node:test";
import { filterSuggestions, recordPrefill, SEARCH_FROM, suggestionsFor } from "./DdnsSuggestions.js";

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
