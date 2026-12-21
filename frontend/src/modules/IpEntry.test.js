import assert from "node:assert/strict";
import { it } from "node:test";
import { canonicalIpEntry, canonicalIpList, isIPv4, isIPv6, isIpOrCidr } from "./IpEntry.js";

it("takes IPv4 and IPv6 addresses and CIDR ranges", () => {
	for (const entry of [
		"203.0.113.7",
		"198.51.100.0/24",
		"0.0.0.0/0",
		"2001:db8::1",
		"2001:DB8::/32",
		"::1/128",
		"::ffff:192.0.2.1",
	]) {
		assert.equal(isIpOrCidr(entry), true, entry);
	}
});

it("refuses anything else", () => {
	for (const entry of [
		"",
		"203.0.113",
		"203.0.113.256",
		"01.2.3.4",
		"198.51.100.0/33",
		"2001:db8::/129",
		"10.0.0.0/",
		"10.0.0.0/8/8",
		"10.0.0.0/x",
		"fe80::1%eth0",
		"example.com",
		" 10.0.0.1",
		"10.0.0.1;",
		7,
		null,
	]) {
		assert.equal(isIpOrCidr(entry), false, String(entry));
	}
});

it("tells the two address families apart", () => {
	assert.equal(isIPv4("10.0.0.1"), true);
	assert.equal(isIPv4("::1"), false);
	assert.equal(isIPv6("::1"), true);
	assert.equal(isIPv6("10.0.0.1"), false);
});

it("writes an entry in its canonical form", () => {
	const cases = {
		"203.0.113.7/32": "203.0.113.7",
		"10.0.0.5/24": "10.0.0.0/24",
		"2001:DB8::1/128": "2001:db8::1",
		"2001:db8:0:0:0:0:0:1": "2001:db8::1",
		"2001:db8::ff/32": "2001:db8::/32",
		"0000:0000:0000:0000:0000:ffff:255.255.255.255": "::ffff:255.255.255.255",
		"0.0.0.0/0": "0.0.0.0/0",
	};
	for (const [entry, canonical] of Object.entries(cases)) {
		assert.equal(canonicalIpEntry(entry), canonical, entry);
	}
});

it("drops repeats of a network and only trims an invalid entry", () => {
	assert.deepEqual(
		canonicalIpList(["10.0.0.0/24", "10.0.0.5/24", " 300.0.0.1 ", "10.0.0.0/24", "192.0.2.1", "192.0.2.1/32"]),
		["10.0.0.0/24", "300.0.0.1", "192.0.2.1"],
	);
});
