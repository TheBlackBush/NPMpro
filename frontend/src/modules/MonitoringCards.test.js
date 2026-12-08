import assert from "node:assert/strict";
import { it } from "node:test";
import { CARDS, cardStates, hasVisibleCard, SETTINGS_PATH } from "./MonitoringCards.js";

const full = {
	trafficEnabled: true,
	crowdsecEnabled: true,
	requestsToday: 10,
	errorRateToday: 0.1,
	activeBans: 2,
	topCountriesToday: [{ country: "DE", requests: 4 }],
};

it("shows data in every card when everything is on and known", () => {
	assert.deepEqual(cardStates(full), { requests: "data", errors: "data", bans: "data", countries: "data" });
});

it("marks the traffic cards off when traffic statistics are off, the bans card when CrowdSec is", () => {
	const off = {
		trafficEnabled: false,
		crowdsecEnabled: false,
		requestsToday: null,
		errorRateToday: null,
		activeBans: null,
		topCountriesToday: null,
	};
	assert.deepEqual(cardStates(off), { requests: "off", errors: "off", bans: "off", countries: "off" });
	assert.deepEqual(cardStates({ ...full, trafficEnabled: false, requestsToday: null, errorRateToday: null }), {
		requests: "off",
		errors: "off",
		bans: "data",
		countries: "off",
	});
});

it("marks a card empty when its feature is on and has no number", () => {
	const states = cardStates({
		...full,
		requestsToday: null,
		errorRateToday: null,
		activeBans: null,
		topCountriesToday: [],
	});
	assert.deepEqual(states, { requests: "empty", errors: "empty", bans: "empty", countries: "empty" });
	assert.equal(cardStates({ ...full, topCountriesToday: null }).countries, "empty");
	assert.equal(cardStates({ ...full, topCountriesToday: [{ country: "--", requests: 3 }] }).countries, "empty");
});

it("counts zero as data", () => {
	const states = cardStates({ ...full, requestsToday: 0, errorRateToday: 0, activeBans: 0 });
	assert.equal(states.requests, "data");
	assert.equal(states.errors, "data");
	assert.equal(states.bans, "data");
});

it("hides every card without permission or without a summary", () => {
	const hidden = { requests: "hidden", errors: "hidden", bans: "hidden", countries: "hidden" };
	assert.deepEqual(cardStates(full, { canView: false }), hidden);
	assert.deepEqual(cardStates(undefined), hidden);
	assert.equal(hasVisibleCard(hidden), false);
	assert.equal(hasVisibleCard(cardStates(full)), true);
});

it("links each card to the settings section of its feature", () => {
	assert.deepEqual(
		Object.keys(SETTINGS_PATH).toSorted((a, b) => a.localeCompare(b)),
		CARDS.toSorted((a, b) => a.localeCompare(b)),
	);
	assert.equal(SETTINGS_PATH.bans, "/settings/crowdsec");
	assert.equal(SETTINGS_PATH.requests, "/settings/monitoring");
});
