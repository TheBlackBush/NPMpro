import assert from "node:assert/strict";
import { it } from "node:test";
import { CERTIFICATE_LIST_EXPAND } from "./CertificateTabs.js";
import { HOST_TYPES } from "./HostTypes.js";
import { filterCertificates, filterHosts, parseFilters } from "./ListFilters.js";
import { visibleNavItems } from "./Navigation.js";
import { findObjects, listLink, SEARCH_TEXT, SEARCH_TYPES, searchTypesOf, shownListCount } from "./ObjectSearch.js";

const typeOf = (id) => SEARCH_TYPES.find((type) => type.id === id);
const namesOf = (id, rows, query, limit) => findObjects(typeOf(id), rows, query, limit).items.map((item) => item.name);

const proxy = {
	id: 1,
	enabled: true,
	domainNames: ["cloud.example.com", "nas.example.com", "files.example.com"],
	forwardScheme: "http",
	forwardHost: "10.0.0.5",
	forwardPort: 8080,
	npmproDirectory: "Living room",
	npmproDescription: "Kitchen camera",
	npmproTags: ["Lab"],
	npmproServers: [{ host: "10.0.0.6" }],
	locations: [{ npmproServers: [{ host: "backup.lan" }] }],
};
const redirection = {
	id: 2,
	enabled: true,
	domainNames: ["old.example.com"],
	forwardScheme: "$scheme",
	forwardDomainName: "new.example.org",
	npmproDirectory: "Moved",
	npmproDescription: "Since May",
	npmproTags: ["web"],
};
const dead = {
	id: 3,
	enabled: true,
	domainNames: ["gone.example.com"],
	npmproDirectory: "Closed",
	npmproDescription: "Shop",
	npmproTags: ["2025"],
};
const stream = {
	id: 4,
	enabled: true,
	incomingPort: 2222,
	forwardingHost: "10.0.0.9",
	forwardingPort: 22,
	npmproDirectory: "Shell",
	npmproDescription: "SSH",
	npmproTags: ["ops"],
	npmproServers: [{ host: "10.0.0.10" }],
};
const certificate = { id: 5, niceName: "Wildcard", domainNames: ["*.example.com"], provider: "other" };
const accessList = { id: 6, name: "Office only" };

// every field a list search compares, per type (rule 2 of the spec)
const FIELDS = {
	proxy: [proxy, ["NAS.example", "http://10.0.0.5:8080", "living", "kitchen", "lab", "10.0.0.6", "backup.lan"]],
	redirection: [redirection, ["old.", "new.example.org", "moved", "since may", "WEB"]],
	dead: [dead, ["gone", "closed", "shop", "2025"]],
	stream: [stream, ["2222", "10.0.0.9:22", "shell", "ssh", "ops", "10.0.0.10"]],
	certificate: [certificate, ["wild", "*.example"]],
	"access-list": [accessList, ["  office ", "ONLY"]],
};

it("finds a row by every field its list compares, whatever the case and the spaces around, and nothing else", () => {
	assert.deepEqual(
		Object.keys(FIELDS),
		SEARCH_TYPES.map((type) => type.id),
	);
	for (const [id, [row, texts]] of Object.entries(FIELDS)) {
		for (const text of texts) assert.equal(findObjects(typeOf(id), [row], text).total, 1, `${id}: ${text}`);
		assert.equal(findObjects(typeOf(id), [row], "zzz").total, 0, id);
	}
});

it("finds the same rows as the search box of the list page", () => {
	const filtersOf = (q) => parseFilters(new URLSearchParams({ q }));
	for (const [id, [row, texts]] of Object.entries(FIELDS)) {
		const type = typeOf(id);
		const rows = [row, { ...row, id: 99, domainNames: ["other.test"], niceName: "x", name: "x", incomingPort: 1 }];
		for (const text of [...texts, "example", "e", "x", "zzz"]) {
			const filter = id === "certificate" ? filterCertificates : filterHosts;
			const listed = filter(rows, filtersOf(text), { searchText: type.searchText, getGroup: () => "" });
			assert.equal(findObjects(type, rows, text).total, listed.length, `${id}: ${text}`);
		}
	}
	assert.equal(typeOf("proxy").searchText, SEARCH_TEXT.proxy);
});

it("finds nothing before something is typed", () => {
	for (const query of ["", "   "])
		assert.deepEqual(findObjects(typeOf("proxy"), [proxy], query), { total: 0, items: [] });
});

it("takes the text as it is, not as a pattern", () => {
	assert.equal(findObjects(typeOf("certificate"), [certificate], "*.example.com").total, 1);
	assert.equal(findObjects(typeOf("proxy"), [proxy], ".*").total, 0);
	assert.equal(findObjects(typeOf("proxy"), [proxy], "[").total, 0);
});

const host = (id, name, extra = {}) => ({ ...dead, id, domainNames: [name], npmproDescription: "", ...extra });

it("a name that starts with the text comes first, then one that contains it, then another field, equal ones by name", () => {
	const rows = [
		host(1, "zoo.test", { npmproDescription: "the nas" }),
		host(2, "my-nas.test"),
		host(3, "nas10.test"),
		host(4, "nas2.test"),
		host(5, "a-nas.test"),
	];
	assert.deepEqual(namesOf("dead", rows, "nas"), [
		"nas2.test",
		"nas10.test",
		"a-nas.test",
		"my-nas.test",
		"zoo.test",
	]);
});

it("shows at most 5 rows of a type and counts all of them", () => {
	const rows = Array.from({ length: 7 }, (_, index) => host(index + 1, `nas${index + 1}.test`));
	const { total, items } = findObjects(typeOf("dead"), rows, "nas");
	assert.equal(total, 7);
	assert.equal(items.length, 5);
	assert.equal(findObjects(typeOf("dead"), rows.slice(0, 5), "nas").items.length, 5);
});

it("a row shows the domain name that matches, the number of the others and the forward address", () => {
	const [first] = findObjects(typeOf("proxy"), [proxy], "nas").items;
	assert.deepEqual(
		[first.name, first.more, first.detail, first.disabled],
		["nas.example.com", 2, "http://10.0.0.5:8080", false],
	);
	// a match in another field keeps the first name
	assert.equal(namesOf("proxy", [proxy], "kitchen")[0], "cloud.example.com");
	// a name that starts with the text wins over an earlier one that only contains it
	assert.equal(namesOf("dead", [{ ...dead, domainNames: ["my-nas.test", "nas.test"] }], "nas")[0], "nas.test");
});

it("the grey text: the target of a redirection and of a stream, nothing for the others", () => {
	const detail = (id, row, query) => findObjects(typeOf(id), [row], query).items[0].detail;
	assert.equal(detail("redirection", redirection, "old"), "new.example.org");
	assert.equal(detail("redirection", { ...redirection, forwardScheme: "https" }, "old"), "https://new.example.org");
	assert.equal(detail("stream", stream, "2222"), "10.0.0.9:22");
	assert.equal(detail("stream", { ...stream, forwardingPort: "" }, "2222"), "10.0.0.9");
	assert.equal(detail("dead", dead, "gone"), "");
	assert.equal(detail("certificate", certificate, "wild"), "");
	assert.equal(detail("access-list", accessList, "office"), "");
});

it("says that a host is disabled; certificates and access lists have no such state", () => {
	const disabled = (id, row, query) => findObjects(typeOf(id), [row], query).items[0].disabled;
	assert.equal(disabled("proxy", { ...proxy, enabled: false }, "nas"), true);
	assert.equal(disabled("stream", { ...stream, enabled: false }, "2222"), true);
	assert.equal(disabled("certificate", certificate, "wild"), false);
	assert.equal(disabled("access-list", accessList, "office"), false);
});

it("offers the types whose menu link the user sees, in menu order and with the link's address", () => {
	const linksOf = (user) => {
		const paths = SEARCH_TYPES.map((type) => type.to);
		return visibleNavItems(user)
			.map((item) => item.to)
			.filter((to) => paths.includes(to));
	};
	const users = [
		{ roles: ["admin"], permissions: {} },
		{ roles: [], permissions: { proxyHosts: "view", streams: "manage", certificates: "hidden" } },
		{ roles: [], permissions: {} },
		undefined,
	];
	for (const user of users)
		assert.deepEqual(
			searchTypesOf(user).map((type) => type.to),
			linksOf(user),
		);
	assert.equal(searchTypesOf(users[0]).length, 6);
	assert.deepEqual(
		searchTypesOf(users[1]).map((type) => type.id),
		["proxy", "stream"],
	);
	assert.deepEqual(searchTypesOf(undefined), []);
});

it("asks for the lists as their pages do, so both share one cache entry", () => {
	for (const id of ["proxy", "redirection", "dead", "stream"]) {
		assert.equal(typeOf(id).listKey, HOST_TYPES[id].listKey);
		assert.equal(typeOf(id).expand, HOST_TYPES[id].expand);
	}
	assert.equal(typeOf("certificate").expand, CERTIFICATE_LIST_EXPAND);
	assert.deepEqual(typeOf("access-list").expand, ["owner", "items", "clients", "npmpro_countries"]);
});

it("links to the list page with the same search", () => {
	assert.equal(listLink(typeOf("proxy"), " a&b c "), "/nginx/proxy?q=a%26b+c");
	assert.equal(
		new URLSearchParams(listLink(typeOf("certificate"), "*.x.com #1").split("?")[1]).get("q"),
		"*.x.com #1",
	);
});

it("a certificate without a name is shown by its first domain name, and nothing breaks without either", () => {
	const unnamed = { id: 7, niceName: "", domainNames: ["a.test"] };
	assert.deepEqual(namesOf("certificate", [unnamed], "a.test"), ["a.test"]);
	const bare = { id: 8, niceName: "", domainNames: [] };
	assert.equal(findObjects(typeOf("certificate"), [bare, unnamed], "zzz").total, 0);
	assert.deepEqual(namesOf("certificate", [bare, unnamed], "a.test"), ["a.test"]);
});

const answered = { data: [], isError: false, failureCount: 0 };
const waiting = { data: undefined, isError: false, failureCount: 0 };
const retrying = { data: undefined, isError: false, failureCount: 1 };
const failed = { data: undefined, isError: true, failureCount: 4 };

it("all answered lists show", () => {
	assert.equal(shownListCount([answered, answered, answered]), 3);
});

it("nothing shows while the first list waits for its first answer", () => {
	assert.equal(shownListCount([waiting, answered, answered]), 0);
});

it("the lists stop before a middle one that waits for its first answer", () => {
	assert.equal(shownListCount([answered, waiting, answered]), 1);
});

it("a list that failed once and retries does not hold back the ones below", () => {
	assert.equal(shownListCount([answered, retrying, answered]), 3);
});

it("a failed list does not hold back the ones below", () => {
	assert.equal(shownListCount([failed, answered, answered]), 3);
});
