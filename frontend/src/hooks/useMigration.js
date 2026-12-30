import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { applyMigration, getMigration, openMigrationFolder, uploadMigration } from "src/api/backend";

/** Whether this instance can take over an older installation, and from where; administrators only */
const useMigrationStatus = () =>
	useQuery({ queryKey: ["migration"], queryFn: () => getMigration(), staleTime: 10_000 });

/** Variables: { file, onProgress?, abortController? }, or nothing for the mounted folder. Resolves to { token, preview } */
const useOpenMigration = () =>
	useMutation({
		mutationFn: ({ file, onProgress, abortController } = {}) =>
			file ? uploadMigration(file, onProgress, abortController) : openMigrationFolder(),
	});

/** Variables: { token, users, customNginx }. A takeover changes the data behind every query */
const useApplyMigration = () => {
	const queryClient = useQueryClient();
	return useMutation({
		mutationFn: ({ token, ...choices }) => applyMigration(token, choices),
		onSuccess: () => queryClient.invalidateQueries(),
	});
};

export { useApplyMigration, useMigrationStatus, useOpenMigration };
