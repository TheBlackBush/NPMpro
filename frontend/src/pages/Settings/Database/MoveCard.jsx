import { ArrowLeftRight, CircleCheck, PlugZap } from "lucide-react";
import { useId, useState } from "react";
import { useFormState, useWatch } from "react-hook-form";
import {
	ApiErrorContent,
	Button,
	ErrorAlert,
	FormErrorNote,
	HookForm,
	SettingLineNote,
	useAppForm,
	useFocusFirstError,
} from "src/components";
import { useTestDatabase } from "src/hooks";
import { intl, T } from "src/locale";
import { showDatabaseMoveModal } from "src/modals";
import {
	failedStepOf,
	initialTarget,
	moveAsApiError,
	moveHint,
	canMove as passed,
	payloadKey,
	stepName,
	testOfValues,
	toPayload,
} from "src/modules/DatabaseMove";
import { errorPaths } from "src/modules/HookForm";
import { openOnRefusedSave } from "src/modules/SettingLayout";
import { SettingsCard } from "../SettingsCard";
import { StatusAlert } from "../StatusAlert";
import { TARGET_FIELDS, TargetFields, validateTarget } from "./TargetFields";

/**
 * The last move failed (kept in memory until the backend restarts): its step and error, so a failure nobody watched
 * is seen; it can be hidden for this page view
 */
function LastFailedMove({ move }) {
	const [hidden, setHidden] = useState(false);
	if (hidden || move?.state !== "failed") return null;
	return (
		<SettingLineNote>
			<ErrorAlert onClose={() => setHidden(true)}>
				<div className="font-medium">
					<T
						id="settings.database.move.failed"
						data={{ step: stepName(failedStepOf(move), (id) => intl.formatMessage({ id })) }}
					/>
				</div>
				<ApiErrorContent error={moveAsApiError(move.error)} />
			</ErrorAlert>
		</SettingLineNote>
	);
}

/**
 * @param {Object} props
 * @param {?{ key: string, result?: Object, error?: unknown }} props.tested  the last test and the values it used
 * @param {Object} props.status  GET /database, for the move window's summary
 */
function MoveForm({ tested, status }) {
	const { isSubmitting, errors, submitCount } = useFormState();
	const focusFirstError = useFocusFirstError();
	const list = useWatch({ name: TARGET_FIELDS });
	const values = Object.fromEntries(TARGET_FIELDS.map((name, index) => [name, list[index]]));
	const baseId = useId();
	const noteId = `${baseId}-note`;
	const hintId = `${baseId}-hint`;
	const testId = `${baseId}-test`;
	const blocked = errorPaths(errors).length > 0;
	// a result belongs to the values it was made with: any change hides it and asks for a new test
	const current = testOfValues(tested, values);
	const canMove = passed(current) && !isSubmitting;
	const hint = isSubmitting ? null : moveHint(current);

	// the card opens on a refused save with an error in its fields, and for every new test result or failed move (Test
	// and Move sit in the title bar, so they run while the card is closed); it is controlled so that this also works
	// while the page is open, and the user may close it again until the next result
	const failed = status?.move?.state === "failed";
	const showing = failed ? "failed" : (current ?? null);
	const [card, setCard] = useState(() => ({
		open: failed,
		seenSubmits: submitCount,
		shown: failed ? "failed" : null,
	}));
	let nextCard = openOnRefusedSave(card, { submitCount, errors, names: TARGET_FIELDS });
	if (showing && showing !== nextCard.shown) nextCard = { ...nextCard, open: true, shown: showing };
	if (nextCard.open !== card.open || nextCard.seenSubmits !== card.seenSubmits || nextCard.shown !== card.shown) {
		setCard(nextCard);
	}

	return (
		<SettingsCard
			id="database-move"
			collapsible
			open={nextCard.open}
			onOpenChange={(open) => setCard({ ...nextCard, open })}
			lines
			title={<T id="settings.database.move" />}
			info={<T id="settings.database.move.description" />}
			actions={
				<>
					<FormErrorNote id={noteId} className="text-right" />
					{hint && !blocked ? (
						<span id={hintId} className="text-right text-sm text-muted-foreground">
							<T id={hint} />
						</span>
					) : null}
					<Button
						type="submit"
						id={testId}
						isLoading={isSubmitting}
						blocked={blocked}
						onBlockedClick={focusFirstError}
						// keeps the focus in the field until the click is done (a blur error would move the button)
						onMouseDown={(e) => e.preventDefault()}
						aria-describedby={blocked ? noteId : undefined}
					>
						<PlugZap aria-hidden="true" />
						<T id="settings.database.test" />
					</Button>
					<Button
						color="primary"
						blocked={!canMove}
						// the next step is the test: a click on the blocked Move goes to its button
						onBlockedClick={(e) =>
							e.currentTarget
								.closest("form")
								?.querySelector(`#${CSS.escape(testId)}`)
								?.focus()
						}
						onClick={() => showDatabaseMoveModal({ status, target: toPayload(values) })}
						aria-describedby={hint && !blocked ? hintId : undefined}
					>
						<ArrowLeftRight aria-hidden="true" />
						<T id="settings.database.move.button" />
					</Button>
				</>
			}
		>
			{/* always mounted, so a screen reader announces the result that appears in it */}
			<SettingLineNote role="status" aria-live="polite" className="empty:hidden">
				{current?.result ? (
					<StatusAlert variant="success" icon={CircleCheck} live={false}>
						{current.result.engine === "sqlite" ? (
							<T id="settings.database.test.ok-sqlite" />
						) : (
							<T id="settings.database.test.ok" data={{ version: current.result.version ?? "" }} />
						)}
					</StatusAlert>
				) : null}
			</SettingLineNote>
			{/* outside the polite region: the alert's own role="alert" announces it once */}
			{current?.error ? (
				<SettingLineNote>
					<ErrorAlert>
						<ApiErrorContent error={current.error} />
					</ErrorAlert>
				</SettingLineNote>
			) : null}
			<LastFailedMove move={status?.move} />
			<SettingLineNote className="text-sm text-muted-foreground">
				<T id="settings.database.move.intro" />
			</SettingLineNote>
			<TargetFields baseId={baseId} />
		</SettingsCard>
	);
}

/**
 * Move to another database: the target's engine and connection, "Test connection", and "Move", which needs a passing
 * test of exactly the values in the form
 *
 * @param {Object} props
 * @param {Object} props.status  GET /database: the database in use and its tables
 */
function MoveCard({ status }) {
	const testDatabase = useTestDatabase();
	const [tested, setTested] = useState(null);
	const [defaultValues] = useState(() => initialTarget());
	const methods = useAppForm({ defaultValues, validate: validateTarget });

	// Enter in a field and "Test connection" both submit the form, which tests the connection
	const onSubmit = async (values) => {
		const payload = toPayload(values);
		const key = payloadKey(payload);
		try {
			const result = await testDatabase.mutateAsync(payload);
			setTested({ key, result });
		} catch (error) {
			setTested({ key, error });
		}
	};

	return (
		<HookForm methods={methods} onSubmit={onSubmit}>
			<MoveForm tested={tested} status={status} />
		</HookForm>
	);
}

export { MoveCard };
