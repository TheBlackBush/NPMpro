import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createDnsCredential, getDnsCredential, testDnsCredentialValues, updateDnsCredential } from "src/api/backend";
import { certificateInvalidations } from "src/modules/HostTypes";

const fetchDnsCredential = (id) => {
	if (id === "new") {
		return Promise.resolve({ id: 0, name: "", provider: "", fields: [], iniSet: false, decryptError: false });
	}
	return getDnsCredential(id, ["certificates", "domains"]);
};

const useDnsCredential = (id) =>
	useQuery({
		queryKey: ["dns-credential", id],
		queryFn: () => fetchDnsCredential(id),
		staleTime: 60 * 1000,
	});

const useSetDnsCredential = () => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (values) => (values.id ? updateDnsCredential(values) : createDnsCredential(values)),
		onSuccess: async ({ id }) => {
			await Promise.all([
				queryClient.invalidateQueries({ queryKey: ["dns-credential", id] }),
				queryClient.invalidateQueries({ queryKey: ["dns-credentials"] }),
				...certificateInvalidations.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
				queryClient.invalidateQueries({ queryKey: ["dns-domains"] }),
				queryClient.invalidateQueries({ queryKey: ["dns-domain-suggestions"] }),
				queryClient.invalidateQueries({ queryKey: ["ddns-suggestions"] }),
				queryClient.invalidateQueries({ queryKey: ["audit-logs"] }),
			]);
		},
	});
};

// Test with the window's values: a mutation, so every click is one provider call and nothing is cached
const useTestDnsCredentialValues = () => useMutation({ mutationFn: testDnsCredentialValues });

export { useDnsCredential, useSetDnsCredential, useTestDnsCredentialValues };
