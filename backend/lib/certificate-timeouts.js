// The longest DNS propagation wait a certificate request may ask for: the maximum of npmpro_propagation_seconds in
// schema/components/certificate-object.json (a test keeps the two equal)
const MAX_PROPAGATION_SECONDS = 3600;
// The maximum older versions accepted: a stored certificate may still hold up to this, and a backup merge keeps it
// (a stored value is never refused on a save that keeps it), while new requests stay at MAX_PROPAGATION_SECONDS
const STORED_PROPAGATION_SECONDS_MAX = 7200;
// How long a certificate route keeps its connection while certbot runs: the longest propagation wait plus time for the
// ACME order. Node's socket timeout cuts the answer off, not certbot, so it must stay above the wait.
const CERTIFICATE_REQUEST_TIMEOUT_MS = 2 * 60 * 60 * 1000;

export { CERTIFICATE_REQUEST_TIMEOUT_MS, MAX_PROPAGATION_SECONDS, STORED_PROPAGATION_SECONDS_MAX };
