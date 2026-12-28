import assert from "node:assert/strict";
import { it } from "node:test";
import {
	AUTH_REQUEST_OPTIONS,
	asksBotDetectionRule,
	authRequestOptions,
	effectiveAuthRequest,
	FORWARD_SCHEME_OPTIONS,
	getOptionHintId,
	getOptionsResetByScheme,
	hasOwnUpstream,
	optionField,
	optionId,
	proxyOptionChanges,
	proxyOptionRows,
	RESPONSE_BUFFERING_MODES,
	responseBufferingField,
	X_FRAME_OPTIONS,
} from "./ProxyOptions.js";

it("switches off what a forward scheme cannot use, as the host and the location rows did", () => {
	assert.deepEqual(proxyOptionChanges("forwardScheme", "http"), {
		forwardScheme: "http",
		npmproFancyindex: false,
	});
	assert.deepEqual(proxyOptionChanges("forwardScheme", "path"), {
		forwardScheme: "path",
		npmproProxyRequestBuffering: false,
		npmproProxyResponseBuffering: "on_auto",
		npmproUpstreamCompression: false,
	});
	assert.deepEqual(proxyOptionChanges("forwardScheme", "grpc"), {
		forwardScheme: "grpc",
		npmproProxyRequestBuffering: false,
		npmproProxyResponseBuffering: "on_auto",
		npmproFancyindex: false,
	});
	assert.deepEqual(proxyOptionChanges("forwardScheme", "empty"), { forwardScheme: "empty" });
});

it("links AppSec and request buffering, and empties the auth upstream without an auth request", () => {
	assert.deepEqual(proxyOptionChanges("npmproCrowdsecAppsec", false), {
		npmproCrowdsecAppsec: false,
		npmproProxyRequestBuffering: false,
	});
	assert.deepEqual(proxyOptionChanges("npmproCrowdsecAppsec", true), { npmproCrowdsecAppsec: true });
	assert.deepEqual(proxyOptionChanges("npmproProxyRequestBuffering", true), {
		npmproProxyRequestBuffering: true,
		npmproCrowdsecAppsec: true,
	});
	assert.deepEqual(proxyOptionChanges("npmproAuthRequest", "none"), {
		npmproAuthRequest: "none",
		npmproAuthRequestUpstream: "",
	});
	assert.deepEqual(proxyOptionChanges("npmproAuthRequest", "authelia"), { npmproAuthRequest: "authelia" });
	assert.deepEqual(proxyOptionChanges("npmproNoindex", true), { npmproNoindex: true });
});

it("names the enabled options a scheme change switches off (the notice under the scheme)", () => {
	const values = {
		npmproProxyRequestBuffering: true,
		npmproProxyResponseBuffering: "on_auto",
		npmproFancyindex: false,
		npmproUpstreamCompression: true,
	};
	assert.deepEqual(getOptionsResetByScheme(values, "path"), [
		"npmproProxyRequestBuffering",
		"npmproUpstreamCompression",
	]);
	assert.deepEqual(getOptionsResetByScheme(values, "empty"), []);
	// response buffering counts as set only away from its default
	assert.deepEqual(getOptionsResetByScheme({ npmproProxyResponseBuffering: "on_auto" }, "grpc"), []);
	assert.deepEqual(getOptionsResetByScheme({ npmproProxyResponseBuffering: "off_auto" }, "grpc"), [
		"npmproProxyResponseBuffering",
	]);
	assert.deepEqual(getOptionsResetByScheme({ npmproProxyResponseBuffering: "ram_only_forced" }, "https"), []);
});

it("names the servers a scheme change to path clears", () => {
	const values = { npmproServers: [{ host: "b.lan" }] };
	assert.deepEqual(getOptionsResetByScheme(values, "path"), ["npmproServers"]);
	assert.deepEqual(getOptionsResetByScheme(values, "https"), []);
	assert.deepEqual(getOptionsResetByScheme({ npmproServers: [] }, "path"), []);
	assert.deepEqual(getOptionsResetByScheme({ npmproServers: [], npmproLbMethod: "least_conn" }, "path"), [
		"npmproServers",
	]);
});

// the rows the Details tab shows, written out by hand to compare with proxyOptionRows
function developRows({ forwardScheme: scheme, npmproProxyRequestBuffering: requestBuffering, ...values }) {
	const httpOnly = scheme !== "http" && scheme !== "https";
	const schemeHint = (option) => getOptionHintId(option, scheme);
	return [
		["npmproNoindex", "host.flags.send-noindex", [], false],
		[
			"npmproCrowdsecAppsec",
			"host.flags.disable-crowdsec-appsec",
			requestBuffering ? ["host.flags.hint.appsec-request-buffering"] : [],
			false,
		],
		[
			"npmproCrowdsecBotDetectionOff",
			"host.flags.disable-bot-detection",
			[
				values.npmproCrowdsecAppsec
					? "host.flags.hint.bot-detection-appsec-off"
					: "host.flags.hint.bot-detection",
			],
			values.npmproCrowdsecAppsec,
		],
		[
			"npmproProxyRequestBuffering",
			"host.flags.disable-request-buffering",
			["host.flags.hint.request-buffering-appsec", schemeHint("npmproProxyRequestBuffering")],
			httpOnly,
		],
		[
			"npmproUpstreamCompression",
			"host.flags.upstream-compression",
			[schemeHint("npmproUpstreamCompression")],
			["path", "empty"].includes(scheme),
		],
		["npmproFancyindex", "host.flags.fancyindex", [schemeHint("npmproFancyindex")], scheme !== "path"],
	].map(([name, labelId, hintIds, disabled]) => ({ name, labelId, hintIds: hintIds.filter(Boolean), disabled }));
}

it("gives the option switches the labels, hints and disabled state the host window had, for every scheme", () => {
	for (const option of FORWARD_SCHEME_OPTIONS) {
		for (const npmproProxyRequestBuffering of [false, true]) {
			for (const npmproCrowdsecAppsec of [false, true]) {
				const values = { forwardScheme: option.value, npmproProxyRequestBuffering, npmproCrowdsecAppsec };
				assert.deepEqual(proxyOptionRows(values), developRows(values), JSON.stringify(values));
			}
		}
	}
});

it("keeps the bot detection value when AppSec or the scheme changes", () => {
	for (const [name, value] of [
		["npmproCrowdsecAppsec", true],
		["npmproCrowdsecAppsec", false],
		["npmproProxyRequestBuffering", true],
		["forwardScheme", "grpc"],
	]) {
		assert.equal("npmproCrowdsecBotDetectionOff" in proxyOptionChanges(name, value), false, name);
	}
	assert.deepEqual(proxyOptionChanges("npmproCrowdsecBotDetectionOff", true), {
		npmproCrowdsecBotDetectionOff: true,
	});
});

it("asks about the CrowdSec rule only for an administrator and only with AppSec on", () => {
	const appsecOn = { npmproCrowdsecAppsec: false };
	assert.equal(asksBotDetectionRule(appsecOn, true), true);
	assert.equal(asksBotDetectionRule(appsecOn, false), false);
	assert.equal(asksBotDetectionRule(appsecOn, undefined), false);
	assert.equal(asksBotDetectionRule({ npmproCrowdsecAppsec: true }, true), false);
});

it("greys out only a bot detection switch that is off while CrowdSec does not have the rule", () => {
	const disabledRows = (values) =>
		proxyOptionRows({ forwardScheme: "http", ...values })
			.filter((row) => row.disabled)
			.map((row) => row.name);
	const known = disabledRows({ ruleMissing: false });
	assert.equal(known.includes("npmproCrowdsecBotDetectionOff"), false);
	assert.deepEqual(
		disabledRows({ ruleMissing: true }).filter((name) => !known.includes(name)),
		["npmproCrowdsecBotDetectionOff"],
	);
	assert.deepEqual(disabledRows({ ruleMissing: true, npmproCrowdsecBotDetectionOff: true }), known);
});

it("lists the schemes, X-Frame-Options and auth requests the host and the location selects had", () => {
	assert.deepEqual(
		FORWARD_SCHEME_OPTIONS.map((option) => option.value),
		["http", "https", "path", "empty", "grpc", "grpcs"],
	);
	assert.deepEqual(X_FRAME_OPTIONS, ["SAMEORIGIN", "DENY", "none", "upstream"]);
	assert.deepEqual(
		AUTH_REQUEST_OPTIONS.map((option) => option.value),
		["none", "anubis", "tinyauth", "oauth2proxy", "voidauth", "authelia", "authentik", "authentik-send-basic-auth"],
	);
	assert.equal(AUTH_REQUEST_OPTIONS.find((option) => option.value === "authelia").label, "authelia (modern)");
});

it("names the fields and ids of the host and of a location row", () => {
	assert.equal(optionField("", "forwardScheme"), "forwardScheme");
	assert.equal(optionField("locations.2", "forwardScheme"), "locations.2.forwardScheme");
	assert.equal(optionId("forwardScheme"), "forwardScheme");
	assert.equal(optionId("forwardScheme", "abc"), "forwardScheme-abc");
});

it("offers Same as host first for a location only", () => {
	assert.equal(authRequestOptions({ location: true })[0].value, "global");
	assert.equal(authRequestOptions({ location: true })[0].labelId, "host.auth-request.global");
	assert.equal(
		authRequestOptions({ location: false }).some((option) => option.value === "global"),
		false,
	);
});

it("has an own upstream only with a provider of its own", () => {
	assert.equal(hasOwnUpstream("authelia"), true);
	assert.equal(hasOwnUpstream("none"), false);
	assert.equal(hasOwnUpstream("global"), false);
	assert.equal(hasOwnUpstream(undefined), false);
	assert.deepEqual(proxyOptionChanges("npmproAuthRequest", "global"), {
		npmproAuthRequest: "global",
		npmproAuthRequestUpstream: "",
	});
	assert.equal(effectiveAuthRequest("tinyauth", "global"), "tinyauth");
	assert.equal(effectiveAuthRequest("tinyauth", "none"), "none");
	assert.equal(effectiveAuthRequest("tinyauth", "authelia"), "authelia");
	assert.equal(effectiveAuthRequest(undefined, "global"), "none");
	assert.equal(effectiveAuthRequest("tinyauth", undefined), "none");
});

it("offers the six response buffering modes in the API's order, each with its label and hint", () => {
	assert.deepEqual(
		RESPONSE_BUFFERING_MODES.map((mode) => [mode.value, mode.labelId, mode.hintId]),
		[
			["on_auto", "host.flags.response-buffering.on-auto", "host.flags.hint.response-buffering.on-auto"],
			["on_forced", "host.flags.response-buffering.on-forced", "host.flags.hint.response-buffering.on-forced"],
			[
				"ram_only_auto",
				"host.flags.response-buffering.ram-only-auto",
				"host.flags.hint.response-buffering.ram-only-auto",
			],
			[
				"ram_only_forced",
				"host.flags.response-buffering.ram-only-forced",
				"host.flags.hint.response-buffering.ram-only-forced",
			],
			["off_auto", "host.flags.response-buffering.off-auto", "host.flags.hint.response-buffering.off-auto"],
			["off_forced", "host.flags.response-buffering.off-forced", "host.flags.hint.response-buffering.off-forced"],
		],
	);
	assert.equal(Object.isFrozen(RESPONSE_BUFFERING_MODES), true);
});

it("shows the chosen mode's hint, and only the http hint with the select disabled for another scheme", () => {
	for (const scheme of ["http", "https"]) {
		assert.deepEqual(
			responseBufferingField({ forwardScheme: scheme, npmproProxyResponseBuffering: "off_forced" }),
			{
				name: "npmproProxyResponseBuffering",
				labelId: "host.flags.response-buffering",
				hintIds: ["host.flags.hint.response-buffering.off-forced"],
				disabled: false,
			},
		);
	}
	for (const scheme of ["path", "empty", "grpc", "grpcs"]) {
		assert.deepEqual(responseBufferingField({ forwardScheme: scheme, npmproProxyResponseBuffering: "on_auto" }), {
			name: "npmproProxyResponseBuffering",
			labelId: "host.flags.response-buffering",
			hintIds: ["host.flags.hint.http-only"],
			disabled: true,
		});
	}
	// a value the list does not have shows no hint
	assert.deepEqual(responseBufferingField({ forwardScheme: "http", npmproProxyResponseBuffering: "x" }).hintIds, []);
});
