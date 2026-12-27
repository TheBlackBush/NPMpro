import { maintenance } from "../lib/database/maintenance.js";
import { isUniqueViolation } from "../lib/database/unique-violation.js";
import { logValue, newUserPermissions, OidcLoginError } from "../lib/oidc-login.js";
import { userNameFromClaims, usernameFromClaims } from "../lib/oidc-rules.js";
import { createSerializer } from "../lib/serializer.js";
import { oidc as logger } from "../logger.js";
import auditLogModel from "../models/audit-log.js";
import userModel from "../models/user.js";
import userPermissionModel from "../models/user_permission.js";
import internalUser from "./user.js";

// The email column has no unique index, so creations for the same email run one after another
const byEmail = createSerializer();

const findByEmail = (email, trx) =>
	userModel.query(trx).where("email", email).orderBy("is_disabled").orderBy("id").first();

const insertRows = (email, name, username, permissions) =>
	userModel.transaction(async (trx) => {
		const existing = await findByEmail(email, trx);
		if (existing) return { user: existing, isNew: false };

		const user = await userModel.query(trx).insertAndFetch({
			email,
			name,
			npmpro_username: username,
			avatar: "",
			roles: [],
			is_disabled: false,
		});
		await userPermissionModel.query(trx).insert({ user_id: user.id, ...permissions });
		await auditLogModel.query(trx).insert({
			user_id: user.id,
			action: "created",
			object_type: "user",
			object_id: user.id,
			meta: { name: user.name, email: user.email, npmpro_username: user.npmpro_username, via: "oidc" },
		});
		return { user, isNew: true };
	});

// a username another user has never stops the sign-in: the user is made without one. The second try is for a username
// that was saved between the check and the insert.
const insertUser = async (email, name, wanted, permissions) => {
	const username = wanted && (await internalUser.isUsernameAvailable(wanted)) ? wanted : null;
	let created;
	try {
		created = await insertRows(email, name, username, permissions);
	} catch (err) {
		if (!username || !isUniqueViolation(err)) throw err;
		created = await insertRows(email, name, null, permissions);
	}
	if (!created.isNew) return created.user;

	const { user } = created;
	logger.info(`Created user ${user.id} from an OIDC sign-in`);
	if (wanted && !user.npmpro_username) {
		logger.info(`User ${user.id} has no username, another user has the one the provider sent`);
	}
	try {
		await userModel
			.query()
			.findById(user.id)
			.patch({ avatar: await internalUser.fetchGravatar(user.id, user.email, user.name) });
	} catch (err) {
		logger.error(`Avatar for the new user ${user.id} could not be set: ${logValue(err.message)}`);
	}

	return userModel.query().findById(user.id);
};

export default {
	/**
	 * Creates a user without a password from the provider claims, or returns the
	 * user that already has this email
	 *
	 * @param   {Object}  claims       claims with a non-empty email
	 * @param   {Object}  permissions  auto_create.permissions
	 * @returns {Promise<Object>}      the user row
	 * @throws  {OidcLoginError}       provider_error for invalid stored permissions, maintenance during a database move
	 */
	createUser: async (claims, permissions) => {
		const checked = newUserPermissions(permissions);
		if (!checked.permissions) {
			logger.error(`Auto-create refused, the stored default permissions are invalid: ${checked.error}`);
			throw new OidcLoginError("provider_error", "Invalid default permissions");
		}

		const email = String(claims.email).toLowerCase().trim();
		const name = (String(userNameFromClaims({ ...claims, email })).trim() || email.split("@")[0]).slice(0, 255);

		// the new user would be missing in the moved database; the claim covers the avatar patch too
		const release = maintenance.tryBeginWrite();
		if (!release) throw new OidcLoginError("maintenance", "A database move is in progress");
		try {
			return await byEmail(() => insertUser(email, name, usernameFromClaims(claims), checked.permissions), email);
		} finally {
			release();
		}
	},
};
