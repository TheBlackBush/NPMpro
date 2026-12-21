// The country value of a client on the local network in the traffic statistics (not a two-letter code). The backend
// holds the same value in lib/blocked-address.js; LocalNetwork.test.js keeps the two equal.
const LOCAL_NETWORK = "~L";

const isLocalNetwork = (code) => code === LOCAL_NETWORK;

export { isLocalNetwork, LOCAL_NETWORK };
