import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { it } from "node:test";

// The windows render outside the Router (EasyModal.Provider wraps <Router /> in App.jsx), so a router API in a window
// or in a component a window uses throws on open. These components use one and are only rendered by pages.
const PAGE_ONLY = new Set([
	"components/ErrorNotFound.jsx",
	"components/ImportExportButtons.jsx",
	"components/Monitoring/EmptyState.jsx",
	"components/Monitoring/StatCard.jsx",
	"components/Monitoring/TopList.jsx",
]);
const SRC = new URL("../", import.meta.url);
const ROUTER_IMPORT = /import\s*\{(?<names>[^}]*)\}\s*from\s*"react-router(?:-dom)?"/gu;
const ROUTER_APIS = new Set([
	"Link",
	"NavLink",
	"Navigate",
	"useNavigate",
	"useLocation",
	"useParams",
	"useSearchParams",
]);
const ALIAS = /\s+as\s+/u;
const SOURCE = /\.jsx?$/u;
const TEST = /\.test\.js$/u;

const sources = (folder) =>
	readdirSync(new URL(folder, SRC), { recursive: true })
		.filter((file) => SOURCE.test(file) && !TEST.test(file))
		.map((file) => `${folder}${file}`);

const routerApis = (file) =>
	[...readFileSync(new URL(file, SRC), "utf8").matchAll(ROUTER_IMPORT)]
		.flatMap((match) => match.groups.names.split(","))
		.map((name) => name.trim().split(ALIAS)[0])
		.filter((name) => ROUTER_APIS.has(name));

it("no window and no shared component uses a router API, except the components only pages render", () => {
	const found = [...sources("modals/"), ...sources("components/")]
		.filter((file) => !PAGE_ONLY.has(file))
		.map((file) => [file, routerApis(file)])
		.filter(([, apis]) => apis.length > 0);
	assert.deepEqual(found, []);
});

it("the page-only components still exist and still use the router (a stale entry is removed)", () => {
	for (const file of PAGE_ONLY) assert.notDeepEqual(routerApis(file), [], file);
});
