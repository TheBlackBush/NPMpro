// Inlined into CrowdSec's bot detection page by build.js: shows the texts of the visitor's browser language and
// follows the state CrowdSec's own script reports (an event for each change, the latest one in a global).
(() => {
	const texts = JSON.parse(document.querySelector("#npmpro-texts").textContent);
	const states = {
		pending: "pending",
		ok: "ok",
		fail: "failed",
		failed: "failed",
		rejected: "rejected",
		"cookies-disabled": "cookies",
	};
	let code = "en";
	for (const tag of [...(navigator.languages ?? []), navigator.language ?? ""]) {
		const base = String(tag).toLowerCase().split("-")[0];
		if (Object.hasOwn(texts, base)) {
			code = base;
			break;
		}
	}
	const own = texts[code];
	document.documentElement.lang = code;
	for (const element of document.querySelectorAll("[data-t]")) element.textContent = own[element.dataset.t];
	const show = (status) => {
		const state = Object.hasOwn(states, status ?? "") ? states[status] : "pending";
		document.documentElement.dataset.state = state;
		document.title = own[state].title;
		for (const element of document.querySelectorAll("[data-c]")) {
			element.textContent = own[state][element.dataset.c];
		}
	};
	globalThis.addEventListener("crowdsec-challenge-status", (event) => show(event.detail?.status));
	show(globalThis.__crowdsecChallengeStatus);
})();
