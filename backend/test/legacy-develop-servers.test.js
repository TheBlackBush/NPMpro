import "./support/secret-key-env.js";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import knexFactory from "knex";
import { knexConfigOf } from "../lib/database/knex-config.js";
import { CONVERSION_STEPS, convertDevelopDatabase, prepareMigrations } from "../lib/database/legacy-develop.js";
import { buildDevelopDatabase, FIXTURE } from "./support/legacy-develop.js";
import { migrateRest, structureOf } from "./support/migrations.js";
import { ENGINES, resetEngine } from "./support/servers.js";

const quiet = { info() {}, warn() {} };
const two = (n) => String(n).padStart(2, "0");

// a driver date as local "YYYY-MM-DD HH:MM:SS"
const localText = (value) => {
	if (!(value instanceof Date)) return String(value);
	const day = `${value.getFullYear()}-${two(value.getMonth() + 1)}-${two(value.getDate())}`;
	return `${day} ${two(value.getHours())}:${two(value.getMinutes())}:${two(value.getSeconds())}`;
};

// the conversion of a develop image database on the real database servers: the structure after NPMpro's whole chain
// equals a fresh database's, the dates come back as local text, and a start that died after any step converts again to
// the same structure
for (const [name, label] of [
	["postgres", "Postgres"],
	["mysql", "MySQL"],
]) {
	const engine = ENGINES[name];
	const ctx = {};
	// NPMpro's own connection config, so MySQL gets the session zone and local dates of production
	const connect = () => {
		const { host, port, user, password, database } = engine.connection();
		return knexFactory(
			knexConfigOf({ engine: name, host, port, user, password, name: database, ssl: { enabled: false } }),
		);
	};
	const build = async (options) => {
		await ctx.knex?.destroy();
		await resetEngine(name);
		ctx.knex = connect();
		await buildDevelopDatabase(ctx.knex, { dir: ctx.dir }, options);
	};
	describe(`Develop database conversion on ${label}`, { skip: engine.skip, timeout: 1_800_000 }, () => {
		before(async () => {
			ctx.dir = await mkdtemp(path.join(os.tmpdir(), "npmpro-develop-"));
		});
		after(async () => {
			await ctx.knex?.destroy();
			if (ctx.dir) await rm(ctx.dir, { recursive: true, force: true });
			await resetEngine(name);
		});
		it("converts a develop database to the structure of a fresh one", async () => {
			await resetEngine(name);
			ctx.knex = connect();
			await migrateRest(ctx.knex, { dir: ctx.dir });
			const fresh = await structureOf(ctx.knex);
			await build({ leftoverKnexTables: true });
			// Postgres keeps its dates (the develop image never shifted them), so they must come back as they were read
			const unconverted = await ctx.knex("proxy_host").where("id", FIXTURE.hosts.buttons).first();
			await prepareMigrations(ctx.knex, { log: quiet, backup: async () => {} });
			const converted = await ctx.knex("proxy_host").where("id", FIXTURE.hosts.buttons).first();
			assert.equal(
				localText(converted.created_on),
				name === "postgres" ? localText(unconverted.created_on) : FIXTURE.localTimes.summer,
			);
			await migrateRest(ctx.knex, { dir: ctx.dir });
			assert.deepEqual(await structureOf(ctx.knex), fresh);
			const admin = await ctx.knex("user").where("id", FIXTURE.admin).first();
			assert.deepEqual(typeof admin.roles === "string" ? JSON.parse(admin.roles) : admin.roles, ["admin"]);
			const location = await ctx.knex("npmpro_location").where("id", FIXTURE.locations.tilde).first();
			assert.equal(location.location_type, "~ ");
		});
		// a build costs minutes on a real server, so one database serves every crash point: each step runs, then runs again
		// (what a start that died right after it does), and the structure must not change between the two
		it("a start that dies after any step ends in the same structure and one trailing space", async () => {
			await build();
			const stepCtx = { engine: name, log: quiet, now: Date.now };
			for (const step of CONVERSION_STEPS) {
				await step.run(ctx.knex, stepCtx);
				const once = await structureOf(ctx.knex);
				await step.run(ctx.knex, stepCtx);
				assert.deepEqual(await structureOf(ctx.knex), once, `a second run of ${step.name}`);
			}
			// the whole conversion on a database every step already ran on
			await convertDevelopDatabase(ctx.knex, { log: quiet });
			const types = await ctx.knex("npmplus_location").orderBy("id").pluck("location_type");
			assert.deepEqual(types, ["^~ ", "= ", "~* ", "", "~ ", ""]);
		});
	});
}
