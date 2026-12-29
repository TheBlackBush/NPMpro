import { after, before, describe } from "node:test";
import knexFactory from "knex";
import { up as upMonitoring } from "../migrations/20261024120000_monitoring.js";
import { up as upVisitors } from "../migrations/20261024200000_monitoring_visitors.js";
import { up as upIndexes } from "../migrations/20261026110000_traffic_indexes.js";
import { settingTable, trafficSplitTests } from "./support/traffic-split.js";

const ctx = {};

describe("local traffic split on SQLite", () => {
	before(async () => {
		ctx.knex = knexFactory({
			client: "better-sqlite3",
			connection: { filename: ":memory:" },
			useNullAsDefault: true,
		});
		await settingTable(ctx.knex);
		await upMonitoring(ctx.knex);
		await upVisitors(ctx.knex);
		await upIndexes(ctx.knex);
	});
	after(() => ctx.knex?.destroy());

	trafficSplitTests(ctx);
});
