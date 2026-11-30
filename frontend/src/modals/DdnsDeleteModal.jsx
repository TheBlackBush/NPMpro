import { useQueryClient } from "@tanstack/react-query";
import { TriangleAlertIcon } from "lucide-react";
import { useId, useState } from "react";
import { deleteDdnsRecord } from "src/api/backend";
import { ApiErrorContent, Button, ErrorAlert } from "src/components";
import {
	AlertDialog,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "src/components/ui/alert-dialog";
import { Checkbox } from "src/components/ui/checkbox";
import { DDNS_KEYS, useDdnsProviders } from "src/hooks";
import { formatDateTime, intl, T } from "src/locale";
import { deleteChoice, deleteFailure } from "src/modules/DdnsDelete";
import EasyModal, { useWindowFocusReturn } from "src/modules/easyModal";
import { showObjectSuccess, showSuccess } from "src/notifications";

const showDdnsDeleteModal = (props) => {
	EasyModal.show(DdnsDeleteModal, props);
};

const INVALIDATIONS = [...DDNS_KEYS, ["dns-credentials"], ["dns-credential"]];

/**
 * The delete question of a manual Dynamic DNS record: delete NPMpro's row, or also the record at the provider (the box
 * is ticked for a record NPMpro made, unticked when it was there before or the maker is unknown, disabled with the
 * reason when the provider cannot delete). When the provider fails or holds another value, the window stays with the
 * error: Try again, or Remove only NPMpro's row.
 */
const DdnsDeleteModal = EasyModal.create(({ record, visible, remove }) => {
	const queryClient = useQueryClient();
	const giveFocusBack = useWindowFocusReturn();
	const boxId = useId();
	const noteId = useId();
	// the window can open before the providers are there: it offers nothing until they are
	const { data: providers, isPending: providersPending } = useDdnsProviders();
	const choice = deleteChoice(
		record,
		providers?.find((p) => p.id === record.provider),
		providersPending,
	);
	// null until the user ticks or unticks: the box then follows the default of the record
	const [userTicked, setUserTicked] = useState(null);
	const ticked = userTicked ?? choice.ticked;
	const [error, setError] = useState(null);
	const [failure, setFailure] = useState(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	const refresh = async () => {
		await Promise.all(INVALIDATIONS.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
	};

	const run = async (atProvider) => {
		if (isSubmitting) return;
		setIsSubmitting(true);
		setError(null);
		try {
			await deleteDdnsRecord(record.id, { atProvider });
			if (atProvider) {
				showSuccess(intl.formatMessage({ id: "ddns.delete.done-at-provider" }, { name: record.name }));
			} else {
				showObjectSuccess("ddns-record", "deleted");
			}
			remove();
			await refresh();
			giveFocusBack?.();
		} catch (err) {
			const failed = deleteFailure(err);
			if (failed === null) {
				setError(<ApiErrorContent error={err} />);
			} else {
				// the row stays, disabled and failed: the list shows it after the refresh
				setFailure({ ...failed, provider: failed.provider ?? choice.values.provider });
				await refresh();
			}
		}
		setIsSubmitting(false);
	};

	const onOpenChange = (open) => {
		if (!open && !isSubmitting) remove();
	};

	const checked = choice.offered && ticked;
	const text = intl.formatMessage(
		{ id: choice.textId },
		{ ...choice.values, ...(choice.values.date ? { date: formatDateTime(choice.values.date) } : {}) },
	);

	return (
		<AlertDialog open={visible} onOpenChange={onOpenChange}>
			<AlertDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
				<AlertDialogHeader>
					<div className="flex size-10 items-center justify-center rounded-full bg-destructive/10 text-destructive">
						<TriangleAlertIcon className="size-5" aria-hidden="true" />
					</div>
					<AlertDialogTitle>
						<T id="object.delete" tData={{ object: "ddns-record" }} />
					</AlertDialogTitle>
					<AlertDialogDescription asChild>
						<div>
							<T id="ddns.delete.content" />
							<div className="mt-2 font-semibold break-words text-foreground">{record.name}</div>
						</div>
					</AlertDialogDescription>
				</AlertDialogHeader>
				<div className="flex items-start gap-2 text-sm">
					<Checkbox
						id={boxId}
						checked={checked}
						disabled={!choice.offered || isSubmitting || failure !== null}
						aria-describedby={noteId}
						onCheckedChange={(value) => setUserTicked(value === true)}
					/>
					<div>
						<label htmlFor={boxId} className="font-medium">
							<T id="ddns.delete.at-provider" />
						</label>
						<div id={noteId} className="mt-0.5 text-muted-foreground">
							{text}
						</div>
					</div>
				</div>
				{checked ? null : (
					<div className="text-sm text-muted-foreground">
						<T id="ddns.delete.stays" />
					</div>
				)}
				<ErrorAlert onClose={() => setError(null)}>{error}</ErrorAlert>
				{failure ? (
					<ErrorAlert>
						{failure.kind === "changed" ? (
							<T id="ddns.delete.changed" />
						) : (
							<T
								id="ddns.delete.failed"
								data={{ provider: failure.provider, message: failure.message ?? "" }}
							/>
						)}
					</ErrorAlert>
				) : null}
				<AlertDialogFooter>
					<AlertDialogCancel disabled={isSubmitting}>
						<T id="cancel" />
					</AlertDialogCancel>
					{failure ? (
						<>
							<Button type="button" outline disabled={isSubmitting} onClick={() => run(false)}>
								<T id="ddns.delete.forget" />
							</Button>
							<Button
								type="button"
								color="danger"
								isLoading={isSubmitting}
								disabled={isSubmitting}
								onClick={() => run(true)}
							>
								<T id="ddns.delete.retry" />
							</Button>
						</>
					) : (
						<Button
							type="button"
							color="danger"
							isLoading={isSubmitting}
							disabled={isSubmitting}
							onClick={() => run(checked)}
						>
							<T id="action.delete" />
						</Button>
					)}
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
});

export { showDdnsDeleteModal };
