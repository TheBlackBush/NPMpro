import { CircleCheck, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { useFormState, useWatch } from "react-hook-form";
import { Button, ErrorAlert, HookForm, useAppForm, useFocusFirstError } from "src/components";
import { useTestDatabase } from "src/hooks";
import { cn } from "src/lib/utils";
import { T } from "src/locale";
import { canMove, initialTarget, moveHint, payloadKey, testOfValues, toPayload } from "src/modules/DatabaseMove";
import { errorPaths } from "src/modules/HookForm";
import { TARGET_FIELDS, TargetFields, validateTarget } from "src/pages/Settings/Database/TargetFields";
import { StatusAlert } from "src/pages/Settings/StatusAlert";

function Fields({ frame: { Body, Footer }, tested, refusals, onBack, onSkip }) {
	const { isSubmitting, errors } = useFormState();
	const focusFirstError = useFocusFirstError();
	const hintId = useId();
	const list = useWatch({ name: TARGET_FIELDS });
	const values = Object.fromEntries(TARGET_FIELDS.map((name, index) => [name, list[index]]));
	const current = testOfValues(tested, values);
	const sqlite = values.engine === "sqlite";
	const ready = sqlite || canMove(current);
	const hint = ready || isSubmitting ? null : moveHint(current);
	const blocked = errorPaths(errors).length > 0;
	return (
		<>
			<Body>
				<p className="mb-3">
					<T id="migration.database.intro" />
				</p>
				<div className="divide-y rounded-lg border">
					<TargetFields baseId={hintId} sqliteNote={false} />
				</div>
				<div role="status" aria-live="polite" className="mt-3 empty:hidden">
					{!sqlite && current?.result ? (
						<StatusAlert variant="success" icon={CircleCheck} live={false}>
							<T id="settings.database.test.ok" data={{ version: current.result.version ?? "" }} />
						</StatusAlert>
					) : null}
				</div>
				<ErrorAlert error={sqlite ? null : current?.error} className="mt-3" />
				{!sqlite && refusals.length > 0 ? (
					<StatusAlert variant="warning" icon={TriangleAlert} className="mt-3" live={false}>
						<T id="migration.database.refusals" data={{ columns: refusals.join(", ") }} />
					</StatusAlert>
				) : null}
			</Body>
			<Footer>
				{onSkip ? (
					<Button variant="ghost" onClick={onSkip} disabled={isSubmitting}>
						<T id="migration.skip" />
					</Button>
				) : null}
				<Button variant="ghost" onClick={onBack} disabled={isSubmitting}>
					<T id="migration.back" />
				</Button>
				{/* with Skip as a third button the group takes a line of its own where the three do not fit */}
				<div
					className={cn(
						"flex flex-wrap items-center justify-end gap-2",
						onSkip ? "ms-auto max-w-full" : "min-w-0 flex-1",
					)}
				>
					{hint ? (
						<span id={hintId} className="text-right text-sm text-muted-foreground">
							<T id={hint} />
						</span>
					) : null}
					{/* one submit button: it tests until the test of exactly these values passed */}
					<Button
						type="submit"
						color="primary"
						isLoading={isSubmitting}
						blocked={blocked}
						onBlockedClick={focusFirstError}
						onMouseDown={(event) => event.preventDefault()}
						aria-describedby={hint ? hintId : undefined}
					>
						<T id={ready ? "migration.apply" : "settings.database.test"} />
					</Button>
				</div>
			</Footer>
		</>
	);
}

/**
 * Where the data goes: SQLite, or a server that passed the connection test
 *
 * @param {Object}   props
 * @param {Object}   props.frame     of the wizard
 * @param {string[]} props.refusals  the columns with a value that a server would refuse
 * @param {Function} props.onBack
 * @param {?Function} props.onSkip   leaves the wizard, null without such a button
 * @param {Function} props.onApply   (target payload, or null for SQLite) => void
 */
function DatabaseStep({ frame, refusals, onBack, onSkip, onApply }) {
	const testDatabase = useTestDatabase();
	const [tested, setTested] = useState(null);
	const [defaultValues] = useState(() => initialTarget("sqlite"));
	const methods = useAppForm({ defaultValues, validate: validateTarget });
	const onSubmit = async (values) => {
		if (values.engine === "sqlite") {
			onApply(null);
			return;
		}
		const payload = toPayload(values);
		if (canMove(testOfValues(tested, values))) {
			onApply(payload);
			return;
		}
		const key = payloadKey(payload);
		try {
			setTested({ key, result: await testDatabase.mutateAsync(payload) });
		} catch (error) {
			setTested({ key, error });
		}
	};
	return (
		<HookForm methods={methods} onSubmit={onSubmit} className={frame.page ? "contents" : undefined}>
			<Fields frame={frame} tested={tested} refusals={refusals} onBack={onBack} onSkip={onSkip} />
		</HookForm>
	);
}

export { DatabaseStep };
