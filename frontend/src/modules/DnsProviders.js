// Which DNS providers the certificate and credential windows offer. A deprecated provider, and one that was removed
// from the list (the backend no longer knows it), stays visible only where it is already stored. Pure.

/**
 * The provider list with an entry for a stored provider that is no longer in it: its key as the name, INI text as its
 * values, deprecated, so it is shown where it is stored and offered nowhere
 *
 * @param   {Object[]|undefined} providers  useDnsProviders rows, undefined while they load
 * @param   {string|null}        [stored]   the stored provider key
 * @returns {Object[]|undefined}
 */
export function withStoredProvider(providers, stored) {
	if (!providers || !stored || providers.some((provider) => provider.id === stored)) return providers;
	return [...providers, { id: stored, name: stored, credentials: "", fields: null, oneOf: null, deprecated: true }];
}

/**
 * @param   {Object[]|undefined} providers
 * @param   {string}             id
 * @returns {boolean}  whether the provider can be chosen for something new
 */
export const isOffered = (providers, id) =>
	Boolean(providers?.some((provider) => provider.id === id && !provider.deprecated));

/**
 * @param   {Object[]|undefined} providers
 * @param   {string|null}        [stored]  the provider that stays although it is no longer offered
 * @returns {{ value: string, label: string }[]}
 */
export const providerOptions = (providers, stored) =>
	(providers ?? [])
		.filter((provider) => !provider.deprecated || provider.id === stored)
		.map((provider) => ({ value: provider.id, label: provider.name }));
