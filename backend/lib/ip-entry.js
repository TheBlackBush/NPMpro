import { isIP } from "node:net";

const IP_ENTRY_CHARS = /^[0-9a-fA-F.:/]+$/u;
const DIGITS = /^\d+$/u;

/**
 * One IP entry: an IPv4/IPv6 address or a CIDR range (trusted proxy IPs, rate limit exclusions)
 *
 * @param   {unknown}  entry
 * @returns {boolean}
 */
const isIpOrCidr = (entry) => {
	if (typeof entry !== "string" || !IP_ENTRY_CHARS.test(entry)) return false;
	const parts = entry.split("/");
	if (parts.length > 2) return false;
	const version = isIP(parts[0]);
	if (version === 0) return false;
	if (parts.length === 1) return true;
	return DIGITS.test(parts[1]) && Number.parseInt(parts[1], 10) <= (version === 4 ? 32 : 128);
};

export { isIpOrCidr };
