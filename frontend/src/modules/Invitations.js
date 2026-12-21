import { normalizePublicUrl } from "./NotificationForms.js";
import { signInMethods } from "./SignInMethods.js";

/**
 * The pure parts of the invitations in the Users list and the user window, and of the reset page's wording
 */

/**
 * Whether invitations are offered: mail configured, the switch on, a valid public URL and password sign-in on (OIDC
 * can turn it off, and the invited user sets a password): what the backend checks before it sends one. false while a
 * setting or the health answer is not loaded.
 *
 * @param   {Object|undefined}  email          GET /settings/email (camelized)
 * @param   {Object|undefined}  notifications  GET /settings/notifications (camelized)
 * @param   {Object|undefined}  health         GET /api (its password flag)
 * @returns {boolean}
 */
export const invitationsOffered = (email, notifications, health) =>
	email?.configured === true &&
	email.invitations === true &&
	health?.password === true &&
	normalizePublicUrl(String(notifications?.publicUrl ?? "").trim()) !== null;

/**
 * invitationsOffered() for the hook: false for a caller that may not read the settings (no request is made), unknown
 * (undefined) until both settings are read, so a loading or failed read neither offers invitations nor says they
 * are not
 *
 * @param   {boolean}  enabled                       the caller is an administrator
 * @param   {{ isSuccess: boolean, data?: Object }}  email          the query of GET /settings/email
 * @param   {{ isSuccess: boolean, data?: Object }}  notifications  the query of GET /settings/notifications
 * @param   {Object|undefined}                       health         GET /api
 * @returns {boolean|undefined}
 */
export const invitationsOfferedState = (enabled, email, notifications, health) => {
	if (!enabled) return false;
	if (!(email.isSuccess && notifications.isSuccess)) return;
	return invitationsOffered(email.data, notifications.data, health);
};

/**
 * The invite option of the new user window: only for an administrator, only for a new user, only while invitations
 * are offered
 *
 * @param   {{ offered: boolean|undefined, isAdmin: boolean, isNew: boolean }}  state
 * @returns {boolean}
 */
export const inviteOptionShown = ({ offered, isAdmin, isNew }) => offered === true && isAdmin && isNew;

/**
 * The note of the new user window that a user without an invitation has no password yet: only for an administrator
 * adding a user while no invitation is offered. Not while OIDC is active (the user may sign in through it) or password
 * sign-in is off (a password would not help), and not before the health answer and the settings are loaded (offered
 * undefined: loading or failed).
 *
 * @param   {{ isNew: boolean, isAdmin: boolean, offered: boolean|undefined, health: Object|undefined }}  state
 * @returns {boolean}
 */
export const noPasswordNoteShown = ({ isNew, isAdmin, offered, health }) =>
	isNew && isAdmin && offered === false && health?.password === true && health.oidc?.active !== true;

/**
 * "Send invitation again" in a row menu: an invited user, while invitations are offered
 *
 * @param   {Object}   user     a users list item
 * @param   {boolean}  offered  invitationsOffered()
 * @returns {boolean}
 */
export const resendShown = (user, offered) => offered && user?.invited === true;

/**
 * The users of the list as it shows them: a user is marked invited only while invitations are offered, else the
 * sign-in column shows "-" as for any user without a sign-in method (no invitation can be out or accepted)
 *
 * @param   {Object[]|undefined}  users    the users list
 * @param   {boolean}             offered  invitationsOffered()
 * @returns {Object[]}
 */
export const listedUsers = (users, offered) =>
	offered ? (users ?? []) : (users ?? []).map((user) => (user.invited ? { ...user, invited: false } : user));

/**
 * The sign-in column's text of a user: "Invited" for an invited user without a sign-in method (listedUsers() clears
 * the flag while invitations are not offered), else the sign-in methods
 *
 * @param   {Object}  user  a users list item
 * @returns {string[]}  translation ids, none for a user without a sign-in method
 */
export const signInLabels = (user) =>
	user?.invited === true && signInMethods(user).length === 0
		? ["user.invited"]
		: signInMethods(user).map((method) => `user.sign-in.${method}`);

/**
 * The request body of a new user: the invite flag only when the option is shown and ticked
 *
 * @param   {Object}   payload  the form values
 * @param   {boolean}  shown    inviteOptionShown()
 * @returns {Object}
 */
export const userCreatePayload = (payload, shown) => {
	const { invite, ...rest } = payload;
	return shown && invite === true ? { ...rest, invite: true } : rest;
};

/**
 * What the answer of an invitation says (create with invite, or resend)
 *
 * @param   {{ invitation?: { sent?: boolean, error?: string, errorI18n?: string,
 *          errorValues?: Object } }|undefined}  result
 * @returns {{ sent: true }|{ sent: false, error: string, i18n: string|undefined, values: Object|undefined }|null}
 *   null when the answer carries no invitation
 */
export const invitationOutcome = (result) => {
	const invitation = result?.invitation;
	if (!invitation) return null;
	if (invitation.sent === true) return { sent: true };
	return {
		sent: false,
		error: invitation.error ?? "",
		i18n: invitation.errorI18n,
		values: invitation.errorValues,
	};
};

/**
 * The wording of the reset page by the purpose of its link ("invite", else a reset): title, button and done text
 *
 * @param   {string|null|undefined}  purpose
 * @returns {{ title: string, button: string, done: string }}  translation ids
 */
export const resetWording = (purpose) =>
	purpose === "invite"
		? {
				title: "reset-password.invite.title",
				button: "reset-password.invite.button",
				done: "reset-password.invite.done",
			}
		: { title: "reset-password.title", button: "save", done: "reset-password.done" };
