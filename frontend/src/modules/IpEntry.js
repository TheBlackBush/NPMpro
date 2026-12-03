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

const V4_BITS = 32n;
const V6_BITS = 128n;
// ::ffff:0:0/96, the IPv4-mapped addresses, as the value of their first 96 bits
const V4_MAPPED_HEAD = 0xffffn;
const V4_SIZE = 2n ** 32n;

// numbers from and to groups of bits, with arithmetic only (an address is up to 128 bits: BigInt)
const fromGroups = (groups, size) => groups.reduce((value, group) => value * size + group, 0n);
const toGroups = (value, size, count) =>
	Array.from({ length: count }, (_v, index) => (value / size ** BigInt(count - 1 - index)) % size);

const v4Value = (address) => fromGroups(address.split(".").map(BigInt), 256n);
const v4Text = (value) => toGroups(value, 256n, 4).join(".");

// the URL parser writes an IPv6 address compressed, lower case and with an embedded IPv4 part as hex
const v6Compressed = (address) => new URL(`http://[${address}]`).hostname.slice(1, -1);
const v6Value = (address) => {
	const [head, tail] = v6Compressed(address).split("::");
	const groups = (text) => (text ? text.split(":") : []);
	const left = groups(head);
	const right = tail === undefined ? [] : groups(tail);
	const all = [...left, ...Array.from({ length: 8 - left.length - right.length }, () => "0"), ...right];
	return fromGroups(
		all.map((group) => BigInt(`0x${group}`)),
		0x10000n,
	);
};
const v6Text = (value) => {
	// an IPv4-mapped address keeps its dotted form (RFC 5952)
	if (value / V4_SIZE === V4_MAPPED_HEAD) return `::ffff:${v4Text(value % V4_SIZE)}`;
	return v6Compressed(
		toGroups(value, 0x10000n, 8)
			.map((group) => group.toString(16))
			.join(":"),
	);
};

/**
 * The canonical form of one valid IP entry, as the backend stores it (lib/ip-entry.js): the address of its network
 * (host bits masked), IPv6 compressed and in lower case, a full prefix (/32, /128) written as the bare address
 *
 * @param   {string}  entry  an entry isIpOrCidr() accepts
 * @returns {string}
 */
export const canonicalIpEntry = (entry) => {
	const [address, prefixText] = entry.split("/");
	const v4 = isIPv4(address);
	const bits = v4 ? V4_BITS : V6_BITS;
	const prefix = prefixText === undefined ? bits : BigInt(Number.parseInt(prefixText, 10));
	const value = v4 ? v4Value(address) : v6Value(address);
	const hostSize = 2n ** (bits - prefix);
	const network = (v4 ? v4Text : v6Text)(value - (value % hostSize));
	return prefix === bits ? network : `${network}/${prefix}`;
};

/**
 * A list as the backend stores it: each valid entry canonical, repeats of a network dropped; an invalid entry is only
 * trimmed and lower-cased, so a check still names it
 *
 * @param   {string[]}  list
 * @returns {string[]}
 */
export const canonicalIpList = (list) => {
	const byText = new Map();
	for (const raw of list) {
		const lower = raw.trim().toLowerCase();
		const entry = isIpOrCidr(lower) ? canonicalIpEntry(lower) : lower;
		if (!byText.has(entry)) byText.set(entry, entry);
	}
	return [...byText.keys()];
};
