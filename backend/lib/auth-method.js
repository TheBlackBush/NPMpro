/**
 * Auth method a session was created with. Tokens without the field count as "password".
 *
 * @param   {Object} [attrs] token attrs
 * @returns {"oidc"|"password"}
 */
export const carryAuthMethod = (attrs) => (attrs?.auth_method === "oidc" ? "oidc" : "password");

export default { carryAuthMethod };
