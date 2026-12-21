import assert from "node:assert/strict";
import { after, before, it } from "node:test";
import { startApi } from "./support/api.js";

let api;

before(async () => {
	api = await startApi();
});
after(() => api.stop());

it("stores a 254 character recipient whole", async () => {
	const recipient = `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(61)}`;
	assert.equal(recipient.length, 254);
	await api.db("npmpro_notification_delivery").insert({
		message_id: "msg_1",
		event: "cert_expiry",
		channel: "mail",
		status: "pending",
		payload: "{}",
		recipient,
		created_on: "2026-11-26 10:00:00",
		modified_on: "2026-11-26 10:00:00",
	});
	assert.equal((await api.db("npmpro_notification_delivery").first()).recipient, recipient);
});

it("keeps the state data as the text it was given", async () => {
	await api.db("npmpro_notification_state").insert({
		key: "cert_expiry:1",
		event: "cert_expiry",
		object_id: "1",
		state: "soon",
		since: "2026-11-26 10:00:00",
		data: '{"days":3}',
	});
	assert.equal(
		(await api.db("npmpro_notification_state").where({ key: "cert_expiry:1" }).first()).data,
		'{"days":3}',
	);
});
