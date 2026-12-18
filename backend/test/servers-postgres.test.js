import { after, before, describe } from "node:test";
import { allowedHostTests } from "./support/allowed-hosts.js";
import { restoreListTests } from "./support/allowed-hosts-restore.js";
import { startApi } from "./support/api.js";
import { hostQueryTests } from "./support/host-queries.js";
import { newInstallTests } from "./support/new-install.js";
import { renewalReloadTests } from "./support/renewal-reload.js";
import { ENGINES, resetEngine } from "./support/servers.js";

const ctx = {};
const engine = ENGINES.postgres;

// biome-ignore lint/correctness/usePlaywrightValidDescribeCallback: node:test takes its options as the second argument
describe("new install and host queries on Postgres", { skip: engine.skip, timeout: 180_000 }, () => {
	before(async () => {
		await resetEngine("postgres");
		ctx.api = await startApi({ env: engine.dbEnv() });
		ctx.admin = await ctx.api.admin();
	});
	after(() => ctx.api?.stop());

	// first: they look at what the first start stored
	newInstallTests(ctx);
	hostQueryTests(ctx);
	allowedHostTests(ctx);
	renewalReloadTests(ctx);
	// replaces users: last
	restoreListTests(ctx);
});
