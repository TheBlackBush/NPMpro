import assert from "node:assert/strict";
import { it } from "node:test";
import { isLocalNetworkAddress } from "../lib/blocked-address.js";
import { NETWORK_CLASSES, networkClass, TAILSCALE_NETWORK } from "../lib/network-class.js";

const CASES = {
	local: [
		"10.0.0.1",
		"172.16.0.1",
		"172.31.255.255",
		"192.168.1.5",
		"127.0.0.1",
		"169.254.10.1",
		"fc00::1",
		"fd12:3456::1",
		"fd7a:115c:a1df:ffff::1",
		"fd7a:115c:a1e1::1",
		"fe80::1",
		"::1",
		"[fd00::1]",
		"::ffff:192.168.1.5",
		"::ffff:c0a8:105",
	],
	tailscale: [
		"100.64.0.0",
		"100.100.100.100",
		"100.127.255.255",
		"fd7a:115c:a1e0::",
		"fd7a:115c:a1e0:ab12:4843:cd96:6258:b240",
		"fd7a:115c:a1e0:ffff:ffff:ffff:ffff:ffff",
		"[fd7a:115c:a1e0::1]",
		"::ffff:100.64.0.1",
		"::ffff:6440:1",
	],
	null: [
		"100.63.255.255",
		"100.128.0.0",
		"172.32.0.1",
		"8.8.8.8",
		"2001:db8::1",
		"::ffff:8.8.8.8",
		"unix:",
		"-",
		"",
		"example.com",
		undefined,
	],
};

for (const [expected, addresses] of Object.entries(CASES)) {
	it(`class ${expected}`, () => {
		for (const address of addresses) assert.equal(String(networkClass(address)), expected, String(address));
	});
}

it("every classed address is a local network address and the other way round", () => {
	for (const address of Object.values(CASES).flat()) {
		assert.equal(networkClass(address) !== null, isLocalNetworkAddress(address), String(address));
	}
});

it("the values that are stored", () => {
	assert.equal(TAILSCALE_NETWORK, "~T");
	assert.deepEqual(NETWORK_CLASSES, {
		local: { country: "~L", id: 1 },
		tailscale: { country: "~T", id: 2 },
	});
});
