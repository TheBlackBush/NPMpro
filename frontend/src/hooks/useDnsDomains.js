import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getDnsDomains, getProviderDomainsForValues, updateDnsDomain } from "src/api/backend";

// a save of domains changes the credentials' Domains column, the window of a credential, the picker and the Keep
// updated suggestions of Dynamic DNS (a name is suggested with the credential whose domain covers it)
const DOMAIN_KEYS = [
	["dns-domains"],
	["dns-credentials"],
	["dns-credential"],
	["dns-domain-suggestions"],
	["ddns-suggestions"],
	["audit-logs"],
];

const useDnsDomains = (expand, options = {}) =>
	useQuery({
		queryKey: ["dns-domains", expand],
		queryFn: () => getDnsDomains(expand),
		staleTime: 60 * 1000,
		...options,
	});

// Load domains with the window's values: a mutation, so every click is one provider call and nothing is cached
const useLoadProviderDomains = () => useMutation({ mutationFn: getProviderDomainsForValues });

const useDomainMutation = (mutationFn) => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn,
		onSuccess: () => Promise.all(DOMAIN_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
	});
};

const useMoveDnsDomain = () => useDomainMutation(updateDnsDomain);

export { DOMAIN_KEYS, useDnsDomains, useLoadProviderDomains, useMoveDnsDomain };
