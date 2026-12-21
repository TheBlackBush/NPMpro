import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getCrowdsecSettings, testCrowdsecSettings, updateCrowdsecSettings } from "src/api/backend";

// enabled false: the read does not run (a window that shows a note to administrators only)
const useCrowdsecSettings = ({ enabled = true } = {}) =>
	useQuery({
		queryKey: ["crowdsec-settings"],
		queryFn: () => getCrowdsecSettings(),
		staleTime: 60 * 1000,
		enabled,
	});

// a save changes what the Monitoring pages and the current user's Monitoring entry show
const useSaveCrowdsecSettings = () => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (values) => updateCrowdsecSettings(values),
		onSuccess: () =>
			Promise.all(
				[
					["crowdsec-settings"],
					["monitoring-crowdsec"],
					["monitoring-summary"],
					["audit-logs"],
					["user"],
					["runtime-settings", "logs"],
					["environment"],
				].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
			),
	});
};

const useTestCrowdsecSettings = () => useMutation({ mutationFn: (values) => testCrowdsecSettings(values) });

export { useCrowdsecSettings, useSaveCrowdsecSettings, useTestCrowdsecSettings };
