import { rm, writeFile } from "node:fs/promises";
import { metaOfProxyHostIds, proxyHostIdsOf } from "../lib/allowed-proxy-hosts.js";
import { maintenance } from "../lib/database/maintenance.js";
import { isUniqueViolation } from "../lib/database/unique-violation.js";
import errs from "../lib/error.js";
import { avatarExt, AVATAR_EXTS as avatarExts, fetchGravatar } from "../lib/gravatar.js";
import { MAIL_LANGUAGES, normalizePublicUrl } from "../lib/mail/settings-rules.js";
import { validateDefaultPermissions } from "../lib/oidc-rules.js";
import { refuseSignInName } from "../lib/password-rules.js";
import { rooted } from "../lib/paths.js";
import { withPasswordFlag } from "../lib/user-json.js";
import { normalizeUsername } from "../lib/username.js";
import { global as logger } from "../logger.js";
import auditLogModel from "../models/audit-log.js";
import authModel from "../models/auth.js";
import userModel from "../models/user.js";
import userPermissionModel from "../models/user_permission.js";
import internalAccountMail from "./account-mail.js";
import internalApiToken from "./api-token.js";
import internalAuditLog from "./audit-log.js";
import internalMail from "./mail.js";
import { getNotificationsConfig, invitationsOffered, sendFailureOf } from "./mail-setting.js";
import { createOidcIdentity } from "./oidc-identity.js";
import internalPasswordToken from "./password-token.js";
import internalToken from "./token.js";

const oidcIdentity = createOidcIdentity({
	knex: userModel.knex(),
	audit: (row) => auditLogModel.query().insert(row),
	tryBeginWrite: maintenance.tryBeginWrite,
});

// The one write of a password: the auth row, the end of every older session, and the end of the reset links and
// invitations that are still out. setPassword and setPasswordByReset share it.
const writePassword = async (trx, userId, type, secret) => {
	const existing_auth = await authModel.query(trx).where("user_id", userId).andWhere("type", type).first();

	if (existing_auth) {
		await authModel.query(trx).where("user_id", userId).andWhere("type", type).patch({
			type, // This is required for the model to encrypt on save
			secret,
		});
	} else {
		await authModel.query(trx).insert({ user_id: userId, type, secret, meta: {} });
	}

	await userModel
		.query(trx)
		.where("id", userId)
		.patch({ npmpro_token_valid_after: Math.floor(Date.now() / 1000) });
	await internalPasswordToken.removeForUser(trx, userId);
};

const notOffered = () => new errs.ValidationError("Invitations are not offered", "error.invite-not-offered");
const notAllowed = () => new errs.ValidationError("This user cannot be invited", "error.invite-not-allowed");

const usernameInUse = () => new errs.ValidationError("This username is already in use", "error.username-in-use");

/**
 * The username of a request as it is stored; empty means none
 *
 * @param   {string|null}  input
 * @returns {string|null}
 */
const usernameFrom = (input) => {
	if (input === null || input === "") return null;
	const username = normalizeUsername(input);
	if (!username) throw new errs.ValidationError("This username is not valid", "error.invalid-username");
	return username;
};

/**
 * Runs the write of a user row. Two saves of one username at the same time both pass the check before the write: the
 * unique index refuses the second, which gets the same answer. The driver's error is dropped, its text holds the values.
 *
 * @param   {Function}     write
 * @param   {string|null}  [username]  the username the write saves
 * @param   {Number}       [userId]    the user it is for, when they exist
 * @returns {Promise<Object>}  what the write returns
 */
const writeWithUsername = async (write, username, userId) => {
	try {
		return await write();
	} catch (err) {
		if (username && isUniqueViolation(err) && !(await internalUser.isUsernameAvailable(username, userId))) {
			throw usernameInUse();
		}
		throw err;
	}
};

/**
 * Makes the invitation token and sends the mail at once (never queued). A failed send does not fail the caller: the
 * user exists, so the answer says what went wrong. The link and the token never reach a log, an audit row or the answer.
 *
 * @param   {Object}  user  the user row (an invited user)
 * @returns {Promise<{sent: boolean, error?: string, error_i18n?: string, error_values?: Object}>}
 */
const sendInvitation = async (user) => {
	try {
		const base = normalizePublicUrl((await getNotificationsConfig()).values.public_url);
		if (!base) throw notOffered();
		const token = await internalPasswordToken.create(user.id, "invite");
		await internalMail.sendNow({
			to: user.email,
			template: "invite",
			language: await internalMail.languageOf(user),
			data: { link: `${base}/reset-password#token=${token}` },
		});
		return { sent: true };
	} catch (err) {
		logger.warn(`invitation: the mail could not be sent (${err?.code ?? err?.name ?? "error"})`);
		return { sent: false, ...(await sendFailureOf(err)) };
	}
};

const internalUser = {
	/**
	 * Whether a user can still be invited, or accept an invitation: enabled, no sign-in method yet (no auth row) and no
	 * OIDC link. A user who set a password or signed in by OIDC is never invited again.
	 *
	 * @param   {Number}  userId
	 * @param   {Object}  [trx]
	 * @returns {Promise<boolean>}
	 */
	isInvited: async (userId, trx) => {
		const row = await userModel.query(trx).findById(userId);
		if (!row || row.is_disabled || row.npmpro_oidc_subject) return false;
		return !(await authModel.query(trx).where("user_id", userId).first());
	},

	/**
	 * Needs an administrator; the first one is created by the setup with an access loaded in setup mode (only while no
	 * active user exists). With data.invite the user gets no password and an invitation mail instead.
	 *
	 * @param   {Access}  access
	 * @param   {Object}  data
	 * @param   {Object}  [options]  for internal callers only, never from a request
	 * @param   {boolean} [options.allowSignInName]  the first administrator of an automated install is always created
	 * @returns {Promise<Object>}  the user; with invite also `invited: true` and `invitation` (sendInvitation's answer)
	 */
	create: async (access, data, { allowSignInName = false } = {}) => {
		const auth = data.auth || null;
		delete data.auth;
		const invite = data.invite === true;
		delete data.invite;

		data.avatar ||= "";
		data.roles ||= [];

		data.email = data.email.toLowerCase();
		if (data.npmpro_username !== undefined) data.npmpro_username = usernameFrom(data.npmpro_username);

		access.canAdmin();

		if (invite) {
			if (auth || data.is_disabled) throw notAllowed();
			if (!(await invitationsOffered())) throw notOffered();
		}
		if (auth && !allowSignInName) {
			refuseSignInName(auth.secret, { email: data.email, username: data.npmpro_username });
		}

		if (!(await internalUser.isEmailAvailable(data.email))) {
			throw new errs.ValidationError(`Email address already in use - ${data.email}`);
		}
		if (data.npmpro_username && !(await internalUser.isUsernameAvailable(data.npmpro_username))) {
			throw usernameInUse();
		}

		const insertUser = async (trx) => {
			const insertedUser = await userModel.query(trx).insertAndFetch(data);
			if (auth) {
				await authModel.query(trx).insert({
					user_id: insertedUser.id,
					type: auth.type,
					secret: auth.secret,
					meta: {},
				});
			}

			await userPermissionModel.query(trx).insert({
				user_id: insertedUser.id,
				visibility: data.roles.includes("admin") ? "all" : "user",
				proxy_hosts: "hidden",
				redirection_hosts: "hidden",
				dead_hosts: "hidden",
				streams: "hidden",
				access_lists: "hidden",
				certificates: "hidden",
			});

			return insertedUser;
		};
		let user = await writeWithUsername(() => userModel.transaction(insertUser), data.npmpro_username);

		await userModel
			.query()
			.findById(user.id)
			.patch({ avatar: await internalUser.fetchGravatar(user.id, user.email, user.name) });

		user = await internalUser.get(access, { id: user.id });

		await internalAuditLog.add(access, {
			action: "created",
			object_type: "user",
			object_id: user.id,
			meta: invite ? { ...user, invited: true } : user,
		});

		if (invite) return { ...user, invited: true, invitation: await sendInvitation(user) };
		return user;
	},

	/**
	 * Sends a new invitation: the new token replaces the old one, so the old link stops working. Only for an invited
	 * user (enabled, no password, no OIDC link).
	 *
	 * @param   {Access}   access
	 * @param   {Integer}  id
	 * @returns {Promise<Object>}  the user with invitation: { sent, error? }
	 */
	invite: async (access, id) => {
		access.canAdmin();
		const user = await internalUser.get(access, { id });
		if (!(await invitationsOffered())) throw notOffered();
		if (!(await internalUser.isInvited(user.id))) throw notAllowed();
		const invitation = await sendInvitation(user);
		// who sent a link that sets the first password, and when: never the token or the link
		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "user",
			object_id: user.id,
			meta: { name: user.name, invitation_sent: invitation.sent },
		});
		return { ...user, invited: true, invitation };
	},

	// Gravatar on or off is read per call (advanced.gravatar)
	fetchGravatar: (id, email, name) => fetchGravatar(id, email, name),

	deleteAvatarFiles: async (id) => {
		for (const e of avatarExts) {
			await rm(rooted(`/data/public/avatar/${id}.${e}`), { force: true });
			await rm(rooted(`/data/public/gravatar/${id}.${e}`), { force: true });
		}
	},

	setAvatar: async (access, id, file) => {
		access.canUser(id);
		const ext = avatarExt(file?.buffer);
		if (!ext) throw new errs.ValidationError("Invalid avatar file type");
		const user = await internalUser.get(access, { id });
		await internalUser.deleteAvatarFiles(user.id);
		await writeFile(rooted(`/data/public/avatar/${user.id}.${ext}`), file.buffer);
		await userModel
			.query()
			.findById(user.id)
			.patch({ avatar: `/images/avatar/${user.id}.${ext}?v=${Date.now()}` });
		const savedUser = await internalUser.get(access, { id: user.id });

		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "user",
			object_id: savedUser.id,
			meta: { ...savedUser, avatar_changed: true },
		});

		return savedUser;
	},

	/**
	 * The UI language of the signed-in user, for the language of their mails. A preference: no audit row.
	 *
	 * @param   {Access}  access
	 * @param   {String}  language  one of the 13 UI codes
	 * @returns {Promise<void>}
	 */
	setLanguage: async (access, language) => {
		if (!MAIL_LANGUAGES.includes(language)) throw new errs.ValidationError("Unknown language");
		const id = access.token.getUserId(0);
		if (!id) throw new errs.PermissionError();
		await userModel.query().findById(id).patch({ npmpro_language: language });
	},

	deleteAvatar: async (access, id) => {
		access.canUser(id);
		const user = await internalUser.get(access, { id });
		for (const e of avatarExts) await rm(rooted(`/data/public/avatar/${user.id}.${e}`), { force: true });
		await userModel.query().findById(user.id).patch({ avatar: "" });
		return internalUser.update(access, { id: user.id });
	},

	/**
	 * @param  {Access}  access
	 * @param  {Object}  data
	 * @param  {Integer} data.id
	 * @param  {String}  [data.email]
	 * @param  {String}  [data.name]
	 * @param  {String}  [data.npmpro_username]  null or empty removes it
	 * @return {Promise<Object>}  the saved user
	 */
	update: async (access, data) => {
		access.canUser(data.id);
		if (data.roles !== undefined) access.canAdmin();
		if (data.id === access.token.getUserId(0) && (data.roles !== undefined || data.is_disabled !== undefined)) {
			throw new errs.PermissionError("You cannot change your own roles or disable yourself.");
		}
		const existingUser = await internalUser.get(access, { id: data.id });
		if (data.email !== undefined) {
			data.email = data.email.toLowerCase();

			if (existingUser.email !== data.email && !(await internalUser.isEmailAvailable(data.email, data.id))) {
				throw new errs.ValidationError(`Email address already in use - ${data.email}`);
			}
		}

		if (data.npmpro_username !== undefined) {
			data.npmpro_username = usernameFrom(data.npmpro_username);
			if (
				data.npmpro_username &&
				!(await internalUser.isUsernameAvailable(data.npmpro_username, existingUser.id))
			) {
				throw usernameInUse();
			}
		}

		if (existingUser.avatar?.startsWith("/images/avatar/")) {
			data.avatar = existingUser.avatar;
		} else {
			data.avatar = await internalUser.fetchGravatar(
				existingUser.id,
				data.email || existingUser.email,
				data.name || existingUser.name,
			);
		}

		if (data.is_disabled) data.npmpro_token_valid_after = Math.floor(Date.now() / 1000);

		// a reset link went to the old address, and enabling the user again must not bring an old link back
		const endsLinks = data.is_disabled || (data.email !== undefined && data.email !== existingUser.email);
		const saveUser = async (trx) => {
			await userModel.query(trx).findById(existingUser.id).patch(data);
			if (endsLinks) await internalPasswordToken.removeForUser(trx, existingUser.id);
		};
		await writeWithUsername(() => userModel.transaction(saveUser), data.npmpro_username, existingUser.id);
		const user = await internalUser.get(access, { id: data.id });

		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "user",
			object_id: user.id,
			meta: user,
		});

		if (data.email !== undefined && data.email !== existingUser.email) {
			await internalAccountMail.noticeAddressChanged(user, existingUser.email);
		}

		return user;
	},

	/**
	 * @param  {Access}   access
	 * @param  {Object}   data
	 * @param  {Integer}  [data.id]          Defaults to the token user
	 * @param  {Array}    [data.expand]
	 * @return {Promise<Object>}  the user row
	 */
	get: async (access, data) => {
		data.id ||= access.token.getUserId(0);

		access.canUser(data.id);

		const query = userModel.query().where("id", data.id).allowGraph("[permissions]").first();

		if (data.expand) query.withGraphFetched(`[${data.expand.join(", ")}]`);

		const row = await query;
		if (!row?.id) {
			throw new errs.ItemNotFoundError(data.id);
		}

		if (row.id === access.token.getUserId(0)) {
			row.goaccess = process.env.GOA === "true" && row.roles.includes("admin");
		}
		return row;
	},

	/**
	 * Whether the email is free, ignoring user_id when given.
	 *
	 * @param   {string}   email
	 * @param   {Integer}  [user_id]
	 * @returns {Promise<boolean>}
	 */
	isEmailAvailable: async (email, user_id) => {
		const query = userModel.query().where("email", "=", email).first();

		if (user_id !== undefined) query.where("id", "!=", user_id);

		const user = await query;

		return !user;
	},

	/**
	 * Whether no other user has the username, disabled users included.
	 *
	 * @param   {string}   username   as it is stored (normalizeUsername)
	 * @param   {Integer}  [user_id]  ignored in the search when given
	 * @returns {Promise<boolean>}
	 */
	isUsernameAvailable: async (username, user_id) => {
		const query = userModel.query().where("npmpro_username", username).first();
		if (user_id !== undefined) query.where("id", "!=", user_id);
		return !(await query);
	},

	/**
	 * @param {Access}  access
	 * @param {Object}  data
	 * @param {Integer} data.id
	 * @returns {Promise<Object>}  the deleted user
	 */
	delete: async (access, data) => {
		access.canAdmin();

		const user = await internalUser.get(access, { id: data.id });

		if (user.id === access.token.getUserId(0)) {
			throw new errs.PermissionError("You cannot delete yourself.");
		}

		await userModel.transaction(async (trx) => {
			await authModel.query(trx).where("user_id", user.id).delete();
			await userPermissionModel.query(trx).where("user_id", user.id).delete();
			await internalApiToken.deleteForUser(trx, user.id);
			await internalPasswordToken.removeForUser(trx, user.id);
			await userModel.query(trx).deleteById(user.id);
		});
		await internalUser.deleteAvatarFiles(user.id);

		await internalAuditLog.add(access, {
			action: "deleted",
			object_type: "user",
			object_id: user.id,
			meta: user,
		});

		return user;
	},

	/**
	 * @param   {Access}  access
	 * @param   {String}  [search_query]
	 * @returns {Promise<Object[]>}  every user by name, with the password and invited flags
	 */
	getAll: async (access, search_query) => {
		access.canAdmin();
		const query = userModel.query().groupBy("id").orderBy("name", "ASC");

		if (typeof search_query === "string") {
			query.where(function () {
				for (const column of ["name", "email", "npmpro_username"]) {
					this.orWhereILike(column, `%${search_query}%`);
				}
			});
		}

		// one row per user and auth type: the password flag reads the password rows, invited any row (like isInvited)
		const [users, auths] = await Promise.all([query, authModel.query().distinct("user_id", "type")]);
		const linked = users.filter((user) => user.npmpro_oidc_subject).map((user) => user.id);
		return withPasswordFlag(
			users.map((user) => user.toJSON()),
			auths.filter((row) => row.type === "password").map((row) => row.user_id),
			linked,
			auths.map((row) => row.user_id),
		);
	},

	/**
	 * The password write of a reset link: the same transaction body as setPassword, without the current-password check
	 * (the link is the proof). Run it inside the transaction of the token's use, so a failed write leaves the link valid.
	 *
	 * @param  {Number}  userId
	 * @param  {String}  secret
	 * @param  {Object}  [trx]  the open transaction; without it the write has its own
	 * @return {Promise<void>}
	 */
	setPasswordByReset: (userId, secret, trx) => {
		const write = async (open) => {
			const account = await userModel.query(open).findById(userId);
			refuseSignInName(secret, { email: account.email, username: account.npmpro_username });
			await writePassword(open, userId, "password", secret);
		};
		return trx ? write(trx) : userModel.transaction(write);
	},

	/**
	 * Sets the password of a user; every older session and open reset or invitation link ends. Setting one's own needs
	 * the current password.
	 *
	 * @param  {Access}  access
	 * @param  {Object}  data
	 * @param  {Integer} data.id
	 * @param  {String}  data.type
	 * @param  {String}  data.secret
	 * @param  {String}  [data.current]  the current password, for the user's own account
	 * @return {Promise<boolean>}
	 */
	setPassword: async (access, data) => {
		access.canUser(data.id);

		const user = await internalUser.get(access, { id: data.id });

		if (user.id === access.token.getUserId(0)) {
			// they're setting their own password. Make sure their current password is correct
			if (!data.current) throw new errs.ValidationError("Current password was not supplied");

			await internalToken.verifyPasswordOf(user.id, data.current);
		}
		refuseSignInName(data.secret, { email: user.email, username: user.npmpro_username });

		await userModel.transaction((trx) => writePassword(trx, user.id, data.type, data.secret));

		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "user",
			object_id: user.id,
			meta: {
				name: user.name,
				password_changed: true,
				auth_type: data.type,
			},
		});

		await internalAccountMail.noticePasswordChanged(user, user.id !== access.token.getUserId(0));

		return true;
	},

	/**
	 * Merges the sent permissions over the stored ones (new rows start hidden). data.meta.proxy_host_ids is the Allowed
	 * Proxy Hosts list: kept when meta is absent, emptied for visibility "all" or hidden proxy hosts, unknown ids
	 * dropped.
	 *
	 * @param  {Access}  access
	 * @param  {Object}  data  { id, visibility?, <section>?, meta? }
	 * @return {Promise<boolean>}
	 */
	setPermissions: async (access, data) => {
		access.canAdmin();

		const user = await internalUser.get(access, { id: data.id });

		const { id, meta, ...permissionData } = data;
		const { row, ids } = await userPermissionModel.transaction(async (trx) => {
			const existing = await userPermissionModel.query(trx).where("user_id", user.id).forUpdate().first();
			const merged = {
				visibility: "user",
				proxy_hosts: "hidden",
				redirection_hosts: "hidden",
				dead_hosts: "hidden",
				streams: "hidden",
				access_lists: "hidden",
				certificates: "hidden",
				...existing,
				...permissionData,
			};
			const permissionError = validateDefaultPermissions(merged);
			if (permissionError) {
				throw new errs.ValidationError(permissionError);
			}

			// without meta the stored list stays; with nothing to apply to, it is emptied
			let hostIds = meta === undefined ? proxyHostIdsOf(existing?.meta) : proxyHostIdsOf(meta);
			if (merged.visibility === "all" || merged.proxy_hosts === "hidden") hostIds = [];
			else if (meta !== undefined && hostIds.length > 0) {
				const known = new Set(await trx("proxy_host").whereIn("id", hostIds).pluck("id"));
				hostIds = hostIds.filter((hostId) => known.has(hostId));
			}
			const values = { user_id: user.id, meta: metaOfProxyHostIds(hostIds) };
			const query = userPermissionModel.query(trx);
			return {
				ids: hostIds,
				row: await (existing
					? query.patchAndFetchById(existing.id, { ...permissionData, ...values })
					: query.insertAndFetch({ ...merged, ...values })),
			};
		});

		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "user",
			object_id: user.id,
			meta: {
				name: user.name,
				permissions: { ...row.toJSON(), meta: { proxy_host_ids: ids } },
			},
		});

		return true;
	},

	/** Ends every session of the user issued up to this second (a fresh token for the caller needs afterRevoke) */
	revokeSessions: async (access, userId) => {
		access.canUser(userId);
		const user = await userModel
			.query()
			.patchAndFetchById(userId, { npmpro_token_valid_after: Math.floor(Date.now() / 1000) });
		if (!user) throw new errs.ItemNotFoundError(userId);

		await internalAuditLog.add(access, {
			action: "updated",
			object_type: "user",
			object_id: user.id,
			meta: {
				name: user.name,
				sessions_revoked: true,
			},
		});

		return true;
	},

	/**
	 * Removes the OIDC link: the next OIDC sign-in with this email links again. The DELETE request is a guarded write
	 * (lib/database/maintenance.js guard), so it needs no claim of its own.
	 *
	 * @param   {Access}   access
	 * @param   {Integer}  userId
	 * @returns {Promise<boolean>}
	 */
	unlinkOidc: async (access, userId) => {
		access.canAdmin();
		const user = await userModel.query().findById(userId);
		if (!user) throw new errs.ItemNotFoundError(userId);
		if (await oidcIdentity.unlink(user.id)) {
			await internalAuditLog.add(access, {
				action: "oidc-unlinked",
				object_type: "user",
				object_id: user.id,
				meta: { name: user.name, email: user.email },
			});
		}
		return true;
	},
};

export default internalUser;
