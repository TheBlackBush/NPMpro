import { Model } from "objection";
import db from "../db.js";
import now from "./now_helper.js";

Model.knex(db());

class UserPermission extends Model {
	$beforeInsert() {
		this.created_on = now();
		this.modified_on = now();
	}

	$beforeUpdate() {
		this.modified_on = now();
	}

	/**
	 * `meta` holds the allowed proxy hosts (lib/allowed-proxy-hosts.js reads it). It stays out of every answer and audit
	 * entry made from this model: the two places that show it to administrators add it by hand. It is not a JSON
	 * attribute on purpose: a damaged text would then fail every request of the user.
	 * @param   {Object}  json
	 * @returns {Object}
	 */
	$formatJson(json) {
		const { meta: _meta, ...rest } = super.$formatJson(json);
		return rest;
	}

	static tableName = "user_permission";
}

export default UserPermission;
