import { checkAdminOnly, checkItemValues } from "../../lib/backup/import-checks.js";

// what a non-admin page import must pass: the value rules, then the administrator-only fields
export const checkPageImport = async ({ knex, plan, data }) => {
	await checkItemValues({ plan, data });
	await checkAdminOnly({ knex, plan, data });
};
