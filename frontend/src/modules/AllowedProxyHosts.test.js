import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	allowedHostLabel,
	allowedHostOptions,
	MAX_SHOWN_HOSTS,
	permissionsPayload,
	takesAllowedHosts,
} from "./AllowedProxyHosts.js";

const HOSTS = [
	{ id: 2, domainNames: ["b.example.com", "www.example.com"] },
	{ id: 1, domainNames: ["a.example.com"] },
	{ id: 3, domainNames: [] },
];
const VALUES = { visibility: "user", proxyHosts: "view", allowedProxyHosts: [1] };

describe("allowed proxy hosts", () => {
	it("lists the hosts by name and finds one by any of its names", () => {
		assert.deepEqual(
			allowedHostOptions(HOSTS, "").options.map((option) => option.value),
			[3, 1, 2],
		);
		assert.deepEqual(allowedHostOptions(HOSTS, "WWW"), {
			options: [{ value: 2, label: "b.example.com, www.example.com" }],
			hidden: 0,
		});
		assert.deepEqual(allowedHostOptions(undefined, ""), { options: [], hidden: 0 });
	});

	it("cuts a long list and counts the rest", () => {
		const many = Array.from({ length: 350 }, (_, index) => ({
			id: index + 1,
			domainNames: [`h${index}.example.com`],
		}));
		const { options, hidden } = allowedHostOptions(many, "");
		assert.equal(options.length, MAX_SHOWN_HOSTS);
		assert.equal(hidden, 350 - MAX_SHOWN_HOSTS);
		assert.equal(allowedHostOptions(many, "h349.").options[0].value, 350);
	});

	it("names a chosen host, also one the list does not hold", () => {
		assert.equal(allowedHostLabel(HOSTS, 1), "a.example.com");
		assert.equal(allowedHostLabel(HOSTS, 9), "#9");
		assert.equal(allowedHostLabel(undefined, 9), "#9");
	});

	it("applies only with created items, visible proxy hosts and no administrator", () => {
		assert.equal(takesAllowedHosts(VALUES, []), true);
		assert.equal(takesAllowedHosts({ ...VALUES, visibility: "all" }, []), false);
		assert.equal(takesAllowedHosts({ ...VALUES, proxyHosts: "hidden" }, []), false);
		assert.equal(takesAllowedHosts(VALUES, ["admin"]), false);
	});

	it("sends the list only while its field is shown", () => {
		assert.deepEqual(permissionsPayload(VALUES, []), {
			visibility: "user",
			proxyHosts: "view",
			meta: { proxyHostIds: [1] },
		});
		assert.deepEqual(permissionsPayload(VALUES, ["admin"]), { visibility: "user", proxyHosts: "view" });
		assert.deepEqual(permissionsPayload({ ...VALUES, visibility: "all" }, []), {
			visibility: "all",
			proxyHosts: "view",
		});
	});
});
