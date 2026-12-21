import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getEnvironment, getRuntimeSettings, updateRuntimeSettings } from "src/api/backend";
import { isEmptyPayload } from "src/modules/RuntimeSettings";

// enabled false: the read does not run (a window that shows a note to administrators only)
const useRuntimeSettings = (group, { enabled = true } = {}) =>
	useQuery({
		queryKey: ["runtime-settings", group],
		queryFn: () => getRuntimeSettings(group),
		staleTime: 60 * 1000,
		enabled,
	});

/**
 * Saves a group. The caller builds the payload with runtimeSettingsPayload.
 */
const useSaveRuntimeSettings = (group) => {
	const queryClient = useQueryClient();
	return useMutation({
		// nothing changed: the API refuses an empty body, so no request is sent
		mutationFn: async (payload) =>
			isEmptyPayload(payload)
				? queryClient.getQueryData(["runtime-settings", group])
				: await updateRuntimeSettings(group, payload),
		onSuccess: () => {
			const keys = [["runtime-settings", group], ["environment"], ["audit-logs"]];
			// Write log files lives next to the traffic statistics: its lock state feeds the monitoring settings
			if (group === "logs") keys.push(["monitoring-settings"]);
			// Redirect all HTTP to HTTPS: the host windows read it from the health check
			if (group === "network") keys.push(["health"]);
			return Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
		},
	});
};

const useEnvironment = () =>
	useQuery({
		queryKey: ["environment"],
		queryFn: () => getEnvironment(),
		staleTime: 60 * 1000,
	});

export { useEnvironment, useRuntimeSettings, useSaveRuntimeSettings };
