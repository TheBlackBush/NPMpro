import { after, before } from "node:test";
import { allowedHostTests } from "./support/allowed-hosts.js";
import { startApi } from "./support/api.js";

// The allowed proxy hosts of a user on SQLite; servers-mysql and servers-postgres run the same tests
const ctx = { plainText: true };

before(async () => {
	ctx.api = await startApi();
	ctx.admin = await ctx.api.admin();
});
after(() => ctx.api?.stop());

allowedHostTests(ctx);
