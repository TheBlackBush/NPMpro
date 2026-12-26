import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import vm from "node:vm";
import { buildChallenge, CHALLENGE_FILE, LANGUAGES, loadTexts } from "../landing-pages/build.js";
import { CHALLENGE_STATES } from "../landing-pages/pages.js";
import { pageHtmlProblems } from "../lib/landing-pages/html.js";
import { BUILTIN_DIR, CHALLENGE_SLOT, GLOBAL_DIR, PAGE_FILES } from "../lib/landing-pages/types.js";

const html = buildChallenge();
const texts = loadTexts();
const SCRIPT = /<script>(?<code>[\s\S]*?)<\/script>/u;
const TEXTS = /<script type="application\/json" id="npmpro-texts">(?<json>[^<]*)<\/script>/u;
const OUTSIDE = /(?:src|href)="(?!data:)[^"]*"|url\((?!["']?data:)[^)]*\)|@import/gu;
const NOSCRIPT = /<main[\s\S]*<noscript><h1>[^<]*JavaScript[^<]*<\/h1>[\s\S]*<\/noscript>[\s\S]*<\/main>/u;
const NOSCRIPT_STYLE = /<noscript><style>\.live,\.track,\.why\{display:none\}<\/style><\/noscript>/u;
const ICON_RULE = /(?<selectors>\[data-state=pending\] \.i-pending[^{]*)\{display:flex\}/u;
// the statuses CrowdSec documents, and the state the page shows for each
const STATUSES = {
	pending: "pending",
	ok: "ok",
	fail: "failed",
	failed: "failed",
	rejected: "rejected",
	"cookies-disabled": "cookies",
};

// runs the page's inline script against a minimal document; status: what CrowdSec's script reported before it ran
const runScript = (languages, status) => {
	const elementsOf = (name) =>
		[...html.matchAll(new RegExp(`data-${name}="([A-Za-z]+)"`, "gu"))].map(([, key]) => ({
			dataset: { [name]: key },
			textContent: "",
		}));
	const found = { "[data-t]": elementsOf("t"), "[data-c]": elementsOf("c") };
	const root = { lang: "en", dataset: {} };
	const listeners = {};
	const context = {
		document: {
			title: "",
			documentElement: root,
			querySelector: () => ({ textContent: html.match(TEXTS).groups.json }),
			querySelectorAll: (selector) => found[selector],
		},
		navigator: { languages, language: languages[0] },
		addEventListener: (name, listener) => {
			listeners[name] = listener;
		},
		__crowdsecChallengeStatus: status,
	};
	vm.runInNewContext(html.match(SCRIPT).groups.code, context);
	return {
		root,
		document: context.document,
		titleElement: found["[data-c]"].find((item) => item.dataset.c === "title"),
		fixed: Object.fromEntries(found["[data-t]"].map((item) => [item.dataset.t, item.textContent])),
		shown: () => Object.fromEntries(found["[data-c]"].map((item) => [item.dataset.c, item.textContent])),
		report: (detail) => listeners["crowdsec-challenge-status"]({ detail }),
	};
};

const textsOf = (code, state) =>
	Object.fromEntries(["title", "text", "witty"].map((key) => [key, texts[code][`challenge_${state}.${key}`]]));

it("the committed page is the build's output", () => {
	assert.equal(readFileSync(CHALLENGE_FILE, "utf8"), html, "stale: run node landing-pages/build.js");
});

it("holds the place of CrowdSec's check exactly once and no other template action", () => {
	assert.deepEqual(html.match(/\{\{[^}]*\}?\}?/gu), [CHALLENGE_SLOT]);
	assert.deepEqual(pageHtmlProblems(html, "challenge"), []);
	assert.ok(!html.includes("@@"));
});

it("loads nothing from outside, which the challenge's CSP would block", () => {
	assert.deepEqual(html.match(OUTSIDE), null);
});

it("shows every state in every language", () => {
	for (const code of LANGUAGES) {
		const page = runScript([code === "zh" ? "zh-CN" : code]);
		assert.equal(page.root.lang, code);
		assert.deepEqual(page.fixed, {
			why: texts[code]["challenge_why.title"],
			whyText: texts[code]["challenge_why.text"],
			footer: texts[code]["footer.npmpro"],
		});
		for (const [status, state] of Object.entries(STATUSES)) {
			page.report({ status });
			assert.equal(page.root.dataset.state, state, status);
			assert.deepEqual(page.shown(), textsOf(code, state), `${code} ${status}`);
			assert.equal(page.document.title, texts[code][`challenge_${state}.title`]);
		}
	}
	assert.equal(runScript(["xx-YY", "fr"]).root.lang, "fr");
	assert.equal(runScript(["xx"]).root.lang, "en");
});

it("shows a status reported before the script ran, and an unknown or missing one as pending", () => {
	assert.equal(runScript(["en"], "cookies-disabled").root.dataset.state, "cookies");
	for (const status of [undefined, "", "constructor", "something-new"]) {
		assert.equal(runScript(["en"], status).root.dataset.state, "pending", String(status));
	}
	const page = runScript(["en"], "ok");
	page.report(null);
	assert.equal(page.root.dataset.state, "pending");
});

it("says without JavaScript that the check needs it, and hides the parts that need the script", () => {
	assert.match(html, NOSCRIPT);
	assert.match(html, NOSCRIPT_STYLE);
});

it("runs its script before CrowdSec's, so the visitor's language shows at once", () => {
	assert.ok(html.indexOf("<script>") < html.indexOf("{{.CrowdsecChallenge}}"));
});

it("writes a repeated status once, so a screen reader does not read it twice", () => {
	const page = runScript(["en"]);
	page.titleElement.textContent = "untouched";
	page.report({ status: "pending" });
	assert.equal(page.titleElement.textContent, "untouched");
	page.report({ status: "ok" });
	assert.equal(page.titleElement.textContent, texts.en["challenge_ok.title"]);
});

it("has a style for every state and moves only without prefers-reduced-motion", () => {
	const { selectors } = html.match(ICON_RULE).groups;
	for (const state of CHALLENGE_STATES) assert.ok(selectors.includes(`[data-state=${state}] .i-`), state);
	const still = html.replaceAll(/@media \(prefers-reduced-motion:no-preference\)\{(?:[^{}]*\{[^{}]*\})*\}/gu, "");
	assert.ok(!still.includes("animation:"));
});

it("npmpro_pages.lua reads the page from its file and looks for the same place", () => {
	const lua = readFileSync(new URL("../../rootfs/usr/local/share/lua/5.1/npmpro_pages.lua", import.meta.url), "utf8");
	assert.ok(lua.includes(`local CHALLENGE_PAGE = "${GLOBAL_DIR}/${PAGE_FILES.challenge}"`));
	assert.ok(lua.includes(`local CHALLENGE_ADMIN_PAGE = "${BUILTIN_DIR}/${PAGE_FILES.challenge}"`));
	assert.ok(lua.includes(`local CHALLENGE_SLOT = "${CHALLENGE_SLOT}"`));
});
