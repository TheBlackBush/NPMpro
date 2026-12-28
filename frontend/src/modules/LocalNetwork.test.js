import assert from "node:assert/strict";
import { it } from "node:test";
import { LOCAL_NETWORK as backendMarker } from "../../../backend/lib/blocked-address.js";
import { TAILSCALE_NETWORK as backendTailscale } from "../../../backend/lib/network-class.js";
import { isLocalNetwork, isTailscaleNetwork, LOCAL_NETWORK, TAILSCALE_NETWORK } from "./LocalNetwork.js";
import { isCountryCode } from "./Monitoring.js";

it("the markers equal the backend's", () => {
	assert.equal(LOCAL_NETWORK, backendMarker);
	assert.equal(TAILSCALE_NETWORK, backendTailscale);
});

it("the markers are not country codes", () => {
	assert.equal(isCountryCode(LOCAL_NETWORK), false);
	assert.equal(isCountryCode(TAILSCALE_NETWORK), false);
});

it("isLocalNetwork matches only the marker", () => {
	assert.equal(isLocalNetwork(LOCAL_NETWORK), true);
	for (const code of ["DE", "--", "", undefined, null, "~l", "~T"]) {
		assert.equal(isLocalNetwork(code), false);
	}
});

it("isTailscaleNetwork matches only the marker", () => {
	assert.equal(isTailscaleNetwork(TAILSCALE_NETWORK), true);
	for (const code of ["DE", "--", "", undefined, null, "~t", "~L"]) {
		assert.equal(isTailscaleNetwork(code), false);
	}
});
