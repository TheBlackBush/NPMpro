// The country value of a client on the local network in the traffic statistics (not a two-letter code). The backend
// holds the same value in lib/blocked-address.js; LocalNetwork.test.js keeps the two equal.
const LOCAL_NETWORK = "~L";

// The same for Tailscale's addresses, which some providers and other VPNs use too (lib/network-class.js)
const TAILSCALE_NETWORK = "~T";

const isLocalNetwork = (code) => code === LOCAL_NETWORK;
const isTailscaleNetwork = (code) => code === TAILSCALE_NETWORK;

export { isLocalNetwork, isTailscaleNetwork, LOCAL_NETWORK, TAILSCALE_NETWORK };
