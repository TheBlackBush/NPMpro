import assert from "node:assert/strict";
import { it } from "node:test";
import { RESPONSE_BUFFERING_DEFAULT, RESPONSE_BUFFERING_MODES } from "../lib/response-buffering.js";
import common from "../schema/common.json" with { type: "json" };

it("lists the response buffering modes of the API schema, in its order, with its default", () => {
	const property = common.properties.npmpro_proxy_response_buffering;
	assert.deepEqual([...RESPONSE_BUFFERING_MODES], property.enum);
	assert.equal(RESPONSE_BUFFERING_DEFAULT, property.default);
	assert.equal(property.type, "string");
	assert.equal(Object.isFrozen(RESPONSE_BUFFERING_MODES), true);
});
