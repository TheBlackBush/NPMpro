import { useMutation, useQueryClient } from "@tanstack/react-query";
import { retryDeadHost, retryFailedHosts, retryProxyHost, retryRedirectionHost, retryStream } from "src/api/backend";
import { HOST_TYPES, saveInvalidations } from "src/modules/HostTypes";

const RETRY = { dead: retryDeadHost, redirection: retryRedirectionHost, stream: retryStream, proxy: retryProxyHost };

/**
 * Writes the config of one host again; the answer is the host (npmproNginxOnline and npmproNginxErr say how it went).
 * The lists, the host, the audit log and the dashboard's counts read again also when the request fails.
 *
 * @param {string} type  dead, redirection, stream or proxy
 */
export const useRetryHost = (type) => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (id) => RETRY[type](id),
		onSettled: (_row, _err, id) =>
			Promise.all(saveInvalidations(type, id).map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
	});
};

/**
 * Retry all: writes the config of every failed host of the types (all the user may manage when none is given); the
 * answer lists the hosts that are online now and the ones that still fail
 */
export const useRetryFailed = () => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: (types) => retryFailedHosts(types),
		onSettled: () =>
			Promise.all(
				[
					...Object.values(HOST_TYPES).flatMap(({ listKey, itemKey }) => [[listKey], [itemKey]]),
					["host-report"],
					["audit-logs"],
				].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
			),
	});
};
