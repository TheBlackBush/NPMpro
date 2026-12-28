import { BlockList, isIP } from "node:net";
import { isLocalNetworkAddress, LOCAL_NETWORK } from "./blocked-address.js";

// the country value of a Tailscale (or other CGNAT) client in the traffic statistics, next to LOCAL_NETWORK; the
// frontend keeps the same value in src/modules/LocalNetwork.js
const TAILSCALE_NETWORK = "~T";

// Tailscale's own ranges; carriers and other VPNs use 100.64.0.0/10 too. Both lie inside the local network ranges.
const tailscale = new BlockList();
tailscale.addSubnet("100.64.0.0", 10, "ipv4");
tailscale.addSubnet("fd7a:115c:a1e0::", 48, "ipv6");

/** Per class: the country value in the statistics and the number stored in traffic_visitor.net_class (0: no class). */
const NETWORK_CLASSES = {
	local: { country: LOCAL_NETWORK, id: 1 },
	tailscale: { country: TAILSCALE_NETWORK, id: 2 },
};

/**
 * @param   {string}  address  an IP address, also IPv4-mapped or in brackets
 * @returns {"local"|"tailscale"|null}  null for a public address and for text that is no IP
 */
const networkClass = (address) => {
	if (!isLocalNetworkAddress(address)) return null;
	const ip = String(address).replace(/^\[|\]$/gu, "");
	// a mapped IPv4 address is checked against the IPv4 rules by BlockList itself
	return tailscale.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4") ? "tailscale" : "local";
};

export { NETWORK_CLASSES, networkClass, TAILSCALE_NETWORK };
