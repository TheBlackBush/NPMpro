import { useQuery } from "@tanstack/react-query";
import { useRef } from "react";
import { getHealth } from "src/api/backend";
import { EXPIRY_WARNING_DAYS } from "src/modules/Expiry";
import {
	healthRefetchInterval,
	healthStateAt,
	nextShownState,
	nextStartingSince,
	rawHealthState,
} from "src/modules/HealthState";

const fetchHealth = () => getHealth();

const useHealth = () => {
	return useQuery({
		queryKey: ["health"],
		queryFn: fetchHealth,
		refetchOnWindowFocus: false,
		// one short retry, so the starting page shows at once; the interval below keeps checking
		retry: 1,
		retryDelay: 1000,
		// 2 seconds while the backend does not answer OK (it is starting), 15 seconds otherwise
		refetchInterval: (query) => healthRefetchInterval(query.state),
		staleTime: 14 * 1000, // 14 seconds
	});
};

// loading, starting (the backend opens its socket after the migrations), unhealthy or ok
const useHealthState = () => {
	const health = useHealth();
	const since = useRef(null);
	const shown = useRef(null);
	const raw = rawHealthState(health);
	const now = Date.now();
	// a check that is running keeps the starting time and the page shown (nextShownState)
	if (raw !== "loading") since.current = nextStartingSince(since.current, raw, now);
	shown.current = nextShownState(shown.current, healthStateAt(raw, since.current, now));
	return { health, state: shown.current };
};

// the days before expiry a certificate shows as expiring soon (the runtime setting), 14 while the health is unknown
const useWarningDays = () => useHealth().data?.certWarningDays ?? EXPIRY_WARNING_DAYS;

// Settings, Network, Redirect all HTTP to HTTPS is on and in effect; every signed-in user can read it here
const useRedirectsAllHttp = () => useHealth().data?.redirectHttp === true;

export { useHealth, useHealthState, useRedirectsAllHttp, useWarningDays };
