import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { it } from "node:test";
import vm from "node:vm";
import { buildChallenge, CHALLENGE_FILE, LANGUAGES, loadTexts } from "../landing-pages/build.js";
import { CHALLENGE_STATES } from "../landing-pages/pages.js";

const html = buildChallenge();
const texts = loadTexts();
const SCRIPT = /<script>(?<code>[\s\S]*?)<\/script>/u;
const TEXTS = /<script type="application\/json" id="npmpro-texts">(?<json>[^<]*)<\/script>/u;
const OUTSIDE = /(?:src|href)="(?!data:)[^"]*"/gu;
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

it("is a template CrowdSec accepts: its challenge exactly once, no other action than the meta tags", () => {
	assert.deepEqual(html.match(/\{\{[^}]*\}?\}?/gu), ["{{.Meta}}", "{{.CrowdsecChallenge}}"]);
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

it("has a style for every state and moves only without prefers-reduced-motion", () => {
	for (const state of CHALLENGE_STATES) assert.ok(html.includes(`[data-state=${state}] .i-`), state);
	const still = html.replaceAll(/@media \(prefers-reduced-motion:no-preference\)\{(?:[^{}]*\{[^{}]*\})*\}/gu, "");
	assert.ok(!still.includes("animation:"));
});

it("the config file loads the page under its own name", () => {
	const config = readFileSync(path.join(path.dirname(CHALLENGE_FILE), "npmpro-challenge-page.yaml"), "utf8");
	assert.match(config, /^name: npmpro\/appsec-bot-challenge-page$/mu);
	assert.ok(config.includes(`  template_path: challenge/${path.basename(CHALLENGE_FILE)}\n`));
});
