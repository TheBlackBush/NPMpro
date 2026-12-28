import { after, before, describe } from "node:test";
import knexFactory from "knex";
import { up as upMonitoring } from "../migrations/20261024120000_monitoring.js";
import { up as upVisitors } from "../migrations/20261024200000_monitoring_visitors.js";
import { up as upIndexes } from "../migrations/20261026110000_traffic_indexes.js";
import { up as upSplit } from "../migrations/20261229120000_traffic_local_split.js";
import { ENGINES, resetEngine } from "./support/servers.js";
import { trafficTotalTests } from "./support/traffic-totals.js";

// The all-hosts traffic totals on the real database servers. A file of its own: servers-postgres.test.js and
// servers-mysql.test.js start the API, whose modules read their database settings when they load.
for (const [name, label] of [
	["postgres", "Postgres"],
	["mysql", "MySQL"],
]) {
	const engine = ENGINES[name];
	const ctx = {};
	describe(`traffic totals on ${label}`, { skip: engine.skip, timeout: 120_000 }, () => {
		before(async () => {
			await resetEngine(name);
			ctx.knex = knexFactory({ client: engine.client, connection: engine.connection() });
			await upMonitoring(ctx.knex);
			await upVisitors(ctx.knex);
			await upIndexes(ctx.knex);
			await upSplit(ctx.knex);
		});
		after(() => ctx.knex?.destroy());

		trafficTotalTests(ctx);
	});
}
