import { useQuery } from "@tanstack/react-query";
import { getLiveLogSources } from "src/api/backend";

const useLiveLogSources = () =>
	useQuery({
		queryKey: ["monitoring", "logs", "sources"],
		queryFn: () => getLiveLogSources(),
		refetchInterval: 60 * 1000,
		refetchIntervalInBackground: false,
		staleTime: 30 * 1000,
		retry: 1,
	});

export { useLiveLogSources };
