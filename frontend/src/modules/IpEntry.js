// same charset as the backend (lib/ip-entry.js, envs.sh TRUST_IP)
const IP_ENTRY_CHARS = /^[0-9a-fA-F.:/]+$/u;
const DIGITS = /^\d+$/u;
const IPV4_PART = /^(?:0|[1-9]\d{0,2})$/u;
const IPV6_GROUP = /^[0-9a-fA-F]{1,4}$/u;

export const isIPv4 = (text) => {
	const parts = text.split(".");
	return parts.length === 4 && parts.every((part) => IPV4_PART.test(part) && Number(part) <= 255);
};

export const isIPv6 = (text) => {
	if (!text.includes(":")) return false;
	const halves = text.split("::");
	if (halves.length > 2) return false;
	let count = 0;
	const groupsOf = (half) => (half === "" ? [] : half.split(":"));
	for (const [index, half] of halves.entries()) {
		const groups = groupsOf(half);
		for (const [i, group] of groups.entries()) {
			// an embedded IPv4 address ends the address and counts as two groups
			if (group.includes(".")) {
				if (index !== halves.length - 1 || i !== groups.length - 1 || !isIPv4(group)) return false;
				count += 2;
			} else if (IPV6_GROUP.test(group)) {
				count += 1;
			} else {
				return false;
			}
		}
	}
	return halves.length === 2 ? count <= 7 : count === 8;
};

/**
 * One IP entry: an IPv4/IPv6 address or a CIDR range (the backend accepts the same)
 *
 * @param   {string}  entry
 * @returns {boolean}
 */
export const isIpOrCidr = (entry) => {
	if (typeof entry !== "string" || !IP_ENTRY_CHARS.test(entry)) return false;
	const parts = entry.split("/");
	if (parts.length > 2) return false;
	const v4 = isIPv4(parts[0]);
	if (!(v4 || isIPv6(parts[0]))) return false;
	if (parts.length === 1) return true;
	return DIGITS.test(parts[1]) && Number(parts[1]) <= (v4 ? 32 : 128);
};
