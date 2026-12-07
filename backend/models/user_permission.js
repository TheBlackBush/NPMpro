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
	 * `meta` holds the allowed proxy hosts of nginx-proxy-manager 2.17 and newer, which NPMpro does not read: it stays in
	 * the database (and in backups) but never reaches an API answer or an audit log entry.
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
