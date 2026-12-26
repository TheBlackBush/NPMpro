import assert from "node:assert/strict";
import { it } from "node:test";
import {
	botDetectionBadge,
	choiceLabelId,
	DEFAULT_SITE_PREVIEWS,
	defaultSitePreview,
	hasPreview,
	landingPayload,
	landingValidate,
	landingValues,
	MAX_PAGE_BYTES,
	PAGE_GROUPS,
	PAGE_TYPES,
	PREVIEW_CHOICES,
	pageHtmlError,
	placeDefaults,
	placeErrors,
	previewPath,
	readPageFile,
	ssiAllowed,
	VISIT_TIMES,
} from "./LandingPageForms.js";

const rules = { message: (id, data) => (data ? `${id} ${JSON.stringify(data)}` : id) };
const DATA = {
	defaultSite: { value: "congratulations", meta: {} },
	pages: Object.fromEntries(PAGE_TYPES.map(({ key }) => [key, { choice: "npmpro", html: "" }])),
};

it("knows the eight global types in the order Settings shows them", () => {
	assert.deepEqual(
		PAGE_TYPES.map(({ api }) => api),
		["not_found", "upstream_error", "denied", "maintenance", "certificate", "ban", "captcha", "challenge"],
	);
});

it("checks a page like the backend: size in bytes, UTF-8, the allowed SSI", () => {
	assert.equal(pageHtmlError("<p>ok</p>"), null);
	assert.equal(pageHtmlError("  "), "error.required");
	assert.equal(pageHtmlError("a".repeat(MAX_PAGE_BYTES + 1)), "landing-pages.error.too-large");
	assert.equal(pageHtmlError("é".repeat(MAX_PAGE_BYTES / 2 + 1)), "landing-pages.error.too-large");
	assert.equal(pageHtmlError("a\ud800"), "landing-pages.error.not-utf8");
	assert.equal(pageHtmlError("a\u0000b"), "landing-pages.error.not-utf8");
	assert.equal(pageHtmlError('<!--# include virtual="/" -->'), "landing-pages.error.ssi");
	assert.ok(
		ssiAllowed('<!--# config timefmt="%Y" --><!--# echo var="date_gmt" --> <!--# echo var="host" default="" -->'),
	);
	assert.ok(ssiAllowed('<!--# echo var="npmpro_visit_time" default="utc" -->'));
	assert.ok(!ssiAllowed('<!--# echo var="remote_addr" encoding="none" -->'));
	assert.ok(!ssiAllowed('<!--# echo var="remote_addr" other="x" -->'));
	assert.ok(!ssiAllowed('<!--# echo var="server_name" -->'));
	assert.ok(!ssiAllowed('<!--# config timefmt="%j" -->'));
	assert.ok(!ssiAllowed('<!--# config other="x" -->'));
	assert.ok(!ssiAllowed("<!--#"));
});

it("bot detection: the place of CrowdSec's check exactly once, its own choices, no preview of CrowdSec's page", () => {
	const slot = "{{.CrowdsecChallenge}}";
	assert.equal(pageHtmlError(`<p>${slot}</p>`, "challenge"), null);
	assert.equal(pageHtmlError("<p></p>", "challenge"), "landing-pages.error.challenge");
	assert.equal(pageHtmlError(slot + slot, "challenge"), "landing-pages.error.challenge");
	assert.equal(pageHtmlError("<p></p>", "ban"), null);
	const page = PAGE_TYPES.find(({ api }) => api === "challenge");
	assert.deepEqual(page.choices, ["npmpro", "crowdsec", "custom"]);
	assert.equal(choiceLabelId(page, "crowdsec"), "landing-pages.choice.crowdsec");
	assert.equal(hasPreview("crowdsec"), false);
	const values = landingValues(DATA);
	const bad = structuredClone(values);
	bad.pages.challenge = { choice: "custom", html: "<p>no check</p>" };
	assert.equal(landingValidate(rules)(bad).pages.challenge.html, "landing-pages.error.challenge");
	bad.pages.challenge.choice = "crowdsec";
	assert.deepEqual(landingPayload(bad, values), { pages: { challenge: { choice: "crowdsec" } } });
});

it("bot detection: a label per state, none while loading, unknown for a failed or strange answer", () => {
	const label = (query) => botDetectionBadge(query)?.labelId.replace("landing-pages.bot-detection.", "");
	assert.equal(botDetectionBadge({}), null);
	assert.deepEqual(botDetectionBadge({ data: { state: "active" } }), {
		tone: "success",
		labelId: "landing-pages.bot-detection.active",
	});
	assert.equal(label({ data: { state: "inactive" } }), "inactive");
	assert.equal(label({ data: { state: "crowdsec_off" } }), "crowdsec-off");
	assert.equal(label({ data: { state: "appsec_off" } }), "appsec-off");
	assert.equal(label({ data: { state: "unknown" } }), "unknown");
	assert.equal(label({ data: { state: "toString" } }), "unknown");
	// the last answer is old news once the question fails
	assert.equal(label({ data: { state: "active" }, isError: true }), "unknown");
});

it("reads an uploaded file: UTF-8 only, at most 1 MiB", () => {
	assert.deepEqual(readPageFile(new TextEncoder().encode("<p>é</p>")), { html: "<p>é</p>" });
	assert.deepEqual(readPageFile(new Uint8Array([0x3c, 0xff, 0x3e])), { error: "landing-pages.error.not-utf8" });
	assert.deepEqual(readPageFile(new Uint8Array(MAX_PAGE_BYTES + 1)), { error: "landing-pages.error.too-large" });
});

it("place defaults and errors: a custom choice needs a valid page", () => {
	assert.deepEqual(placeDefaults("proxyHost", {}), {
		npmproPageNotFound: "upstream",
		npmproPageNotFoundHtml: "",
		npmproPageUpstream: "global",
		npmproPageUpstreamHtml: "",
		npmproPageMaintenance: "global",
		npmproPageMaintenanceHtml: "",
	});
	assert.deepEqual(placeDefaults("accessList", { npmproDeniedPage: "plain", npmproDeniedPageHtml: "x" }), {
		npmproDeniedPage: "plain",
		npmproDeniedPageHtml: "x",
	});
	assert.deepEqual(placeErrors(rules, "deadHost", { npmproPage: "custom", npmproPageHtml: "" }), {
		npmproPageHtml: "error.required",
	});
	assert.deepEqual(placeErrors(rules, "deadHost", { npmproPage: "global", npmproPageHtml: "" }), {});
	assert.equal(choiceLabelId({ api: "not_found" }, "upstream"), "landing-pages.choice.upstream-site");
	assert.equal(choiceLabelId({ api: "upstream_error" }, "upstream"), "landing-pages.choice.upstream-error");
	assert.equal(choiceLabelId({ api: "denied" }, "npmpro"), "landing-pages.choice.npmpro.denied");
	assert.equal(choiceLabelId({ api: "captcha" }, "custom"), "landing-pages.choice.custom");
	assert.equal(choiceLabelId({ api: "denied" }, "plain"), "landing-pages.choice.plain");
});

it("preview paths", () => {
	assert.equal(previewPath({ source: "global", type: "ban" }), "/api/settings/landing-pages/preview/global/ban");
	assert.equal(
		previewPath({ source: "npmpro", type: "default_site" }),
		"/api/settings/landing-pages/preview/npmpro/default_site",
	);
	assert.equal(
		previewPath({ source: "proxy-host", id: 4, type: "maintenance" }),
		"/api/settings/landing-pages/preview/proxy-host/4/maintenance",
	);
	assert.equal(previewPath({ source: "dead-host", id: 2 }), "/api/settings/landing-pages/preview/dead-host/2");
	assert.equal(previewPath({ source: "access-list", id: 9 }), "/api/settings/landing-pages/preview/access-list/9");
});

it("Preview follows the saved choice, as the backend preview does", () => {
	assert.deepEqual(PREVIEW_CHOICES, ["global", "npmpro", "custom"]);
	for (const choice of PREVIEW_CHOICES) assert.equal(hasPreview(choice), true, choice);
	// the site's own page, the upstream's own error, nginx's plain page, an unsaved host: no page to preview
	for (const choice of ["upstream", "plain", undefined, null, ""]) assert.equal(hasPreview(choice), false, choice);
	assert.deepEqual(DEFAULT_SITE_PREVIEWS, ["congratulations", "404", "html"]);
	const saved = "/api/settings/landing-pages/preview/global/default_site";
	for (const value of [...DEFAULT_SITE_PREVIEWS, undefined]) assert.equal(defaultSitePreview(value), saved, value);
	assert.equal(defaultSitePreview("redirect"), null);
	assert.equal(defaultSitePreview("444"), null);
});

it("Settings: values, validation, and a payload of what changed only", () => {
	const values = landingValues(DATA);
	assert.equal(values.defaultSite.value, "congratulations");
	assert.deepEqual(values.pages.ban, { choice: "npmpro", html: "" });
	assert.deepEqual(landingPayload(values, values), {});
	const changed = structuredClone(values);
	changed.pages.ban = { choice: "custom", html: "<p>b</p>" };
	assert.deepEqual(landingPayload(changed, values), { pages: { ban: { choice: "custom", html: "<p>b</p>" } } });
	changed.defaultSite.value = "404";
	assert.deepEqual(landingPayload(changed, values).defaultSite, { value: "404", meta: {} });
	const bad = structuredClone(values);
	bad.pages.captcha = { choice: "custom", html: "" };
	bad.defaultSite = { value: "redirect", redirect: "", html: "", status: "" };
	const errors = landingValidate(rules)(bad);
	assert.equal(errors.pages.captcha.html, "error.required");
	assert.equal(errors.defaultSite.redirect, "error.required");
	assert.deepEqual(landingValidate(rules)(values), {});
	const stray = structuredClone(values);
	stray.pages.ban = { choice: "custom", html: "<!--# include virtual='x' -->" };
	assert.equal(landingValidate(rules)(stray).pages.ban.html, "landing-pages.error.ssi");
	// a failing paste, then back to the NPMpro page: Save goes through and sends no html
	stray.pages.ban = { choice: "npmpro", html: "<!--# include virtual='x' -->" };
	assert.deepEqual(landingValidate(rules)(stray), {});
	assert.deepEqual(landingPayload(stray, values), {});
	const saved = structuredClone(values);
	saved.pages.ban = { choice: "custom", html: "<p>kept</p>" };
	stray.pages.ban = { choice: "npmpro", html: "<p>kept</p>edited" };
	assert.deepEqual(landingPayload(stray, saved), { pages: { ban: { choice: "npmpro" } } });
	// a second save diffs against the first
	const second = structuredClone(saved);
	second.pages.ban.html = "<p>again</p>";
	assert.deepEqual(landingPayload(second, saved), { pages: { ban: { choice: "custom", html: "<p>again</p>" } } });
	assert.deepEqual(landingValues({ defaultSite: DATA.defaultSite }).pages.ban, { choice: "npmpro", html: "" });
});

it("Settings: the visit time is read, utc without one, and sent only when it changed", () => {
	assert.deepEqual(VISIT_TIMES, ["utc", "local", "local-utc"]);
	assert.equal(landingValues(DATA).visitTime, "utc");
	assert.equal(landingValues({ ...DATA, visitTime: "local" }).visitTime, "local");
	assert.equal(landingValues({ ...DATA, visitTime: "other" }).visitTime, "utc");
	const values = landingValues(DATA);
	assert.deepEqual(landingPayload(values, values), {});
	assert.deepEqual(landingPayload({ ...values, visitTime: "local-utc" }, values), { visitTime: "local-utc" });
	const both = structuredClone(values);
	both.visitTime = "local";
	both.pages.ban = { choice: "custom", html: "<p>b</p>" };
	assert.deepEqual(landingPayload(both, values), {
		visitTime: "local",
		pages: { ban: { choice: "custom", html: "<p>b</p>" } },
	});
});

it("PAGE_GROUPS lists every page type exactly once", () => {
	const listed = PAGE_GROUPS.flatMap((group) => group.keys).sort((a, b) => a.localeCompare(b));
	assert.deepEqual(
		listed,
		PAGE_TYPES.map((page) => page.key).sort((a, b) => a.localeCompare(b)),
	);
});
