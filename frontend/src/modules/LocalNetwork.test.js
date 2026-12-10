import assert from "node:assert/strict";
import { it } from "node:test";
import { LOCAL_NETWORK as backendMarker } from "../../../backend/lib/blocked-address.js";
import { LOCAL_NETWORK } from "./LocalNetwork.js";
import { isCountryCode } from "./Monitoring.js";

it("the marker equals the backend's", () => {
	assert.equal(LOCAL_NETWORK, backendMarker);
});

it("the marker is not a country code", () => {
	assert.equal(isCountryCode(LOCAL_NETWORK), false);
});
