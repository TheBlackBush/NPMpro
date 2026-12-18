import { generateApiToken } from "../../lib/api-token.js";

const SECTIONS = ["proxy_hosts", "redirection_hosts", "dead_hosts", "streams", "access_lists", "certificates"];
const now = () => Math.floor(Date.now() / 1000);
let tokens = 0;

// an API token of the admin user with the Administrator switch and the highest levels, and a client that sends it
// (its own address, no session); allow_delete is off unless asked for
const adminToken = async (api, { allowDelete = false } = {}) => {
	const id = (await (await api.admin()).get("/users/me")).body.id;
	tokens += 1;
	const made = generateApiToken();
	await api.db("npmpro_api_token").insert({
		user_id: id,
		name: `admin token ${tokens}`,
		lookup_id: made.lookupId,
		secret_hash: made.secretHash,
		visibility: "all",
		is_admin: true,
		allow_delete: allowDelete,
		...Object.fromEntries(SECTIONS.map((s) => [s, "manage"])),
		created_on: now(),
		expires_on: now() + 3600,
	});
	const client = api.client();
	const auth = { authorization: `Bearer ${made.token}` };
	return {
		get: (url, headers) => client.get(url, { headers: { ...auth, ...headers } }),
		post: (url, body) => client.post(url, body, { headers: auth }),
		put: (url, body) => client.put(url, body, { headers: auth }),
		delete: (url) => client.delete(url, { headers: auth }),
	};
};

export { adminToken };
