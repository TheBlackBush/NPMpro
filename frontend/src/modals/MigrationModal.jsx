import { PackageOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cancelMigration } from "src/api/backend";
import { AppModal, Button, ErrorAlert, Loading } from "src/components";
import { Progress } from "src/components/ui/progress";
import { useApplyMigration, useDatabase, useMigrationStatus, useOpenMigration, useStartDatabaseMove } from "src/hooks";
import { intl, T } from "src/locale";
import EasyModal from "src/modules/easyModal";
import {
	answerLost,
	asksForDatabase,
	canRetryWithoutCustom,
	isExpired,
	reasonText,
	stepsFor,
} from "src/modules/Migration";
import { showDatabaseMoveModal } from "./DatabaseMoveModal";
import { DatabaseStep } from "./Migration/DatabaseStep";
import { PreviewStep } from "./Migration/PreviewStep";
import { ResultStep } from "./Migration/ResultStep";
import { SourceStep } from "./Migration/SourceStep";

const label = (id) => intl.formatMessage({ id });
// the backend words a lost preview as that of a backup
const EXPIRED = new Error("migration.error.session-expired");

const showMigrationModal = () => {
	EasyModal.show(MigrationModal);
};

/**
 * The takeover of an older installation: source, preview, database, result. Nothing changes before the takeover is
 * started; closing the window before that removes the uploaded files from the server.
 */
const MigrationModal = EasyModal.create(({ visible, remove }) => {
	const status = useMigrationStatus();
	// fetched once: after the takeover and the move the steps must not change under the result
	const database = useDatabase({ staleTime: Number.POSITIVE_INFINITY });
	const openMigration = useOpenMigration();
	const applyMigration = useApplyMigration();
	const startMove = useStartDatabaseMove();
	const [step, setStep] = useState("source");
	const [progress, setProgress] = useState(null);
	const [error, setError] = useState(null);
	const [opened, setOpened] = useState(null);
	const [choices, setChoices] = useState({ users: true, customNginx: true });
	const [result, setResult] = useState(null);
	const [move, setMove] = useState(null);
	const [running, setRunning] = useState(false);
	// what the first answer said: a later one describes the instance after the takeover
	const [before, setBefore] = useState(null);
	if (before === null && database.data) setBefore(database.data);
	// the target holds the password: only here, and only until the move is done
	const target = useRef(null);
	const token = useRef(null);
	const closed = useRef(false);
	const abort = useRef(null);

	// the password must not stay behind: the variables of the move request hold it too
	const forgetTarget = () => {
		target.current = null;
		startMove.reset();
	};

	const release = () => {
		if (token.current) cancelMigration(token.current).catch(() => undefined);
		token.current = null;
	};
	useEffect(
		() => () => {
			target.current = null;
		},
		[],
	);
	const close = () => {
		if (running) return;
		closed.current = true;
		forgetTarget();
		abort.current?.abort();
		release();
		remove();
	};

	const open = async (file) => {
		setError(null);
		if (file && file.size > status.data.maxUpload) {
			setError(new Error("migration.error.too-large"));
			return;
		}
		setProgress(file ? 0 : null);
		abort.current = new AbortController();
		try {
			const answer = await openMigration.mutateAsync({
				file,
				onProgress: setProgress,
				abortController: abort.current,
			});
			token.current = answer.token;
			if (closed.current) {
				release();
				return;
			}
			setOpened(answer);
			setChoices({ users: true, customNginx: true });
			setStep("preview");
		} catch (err) {
			if (!closed.current) setError(err);
		}
	};

	const runMove = async () => {
		const { engine } = target.current;
		setRunning(true);
		try {
			const { id } = await startMove.mutateAsync(target.current);
			startMove.reset();
			showDatabaseMoveModal({
				status: before,
				// the window follows a started move and needs no more than the engine
				target: { engine },
				moveId: id,
				onEnd: (end) => {
					// only a failed move is offered again
					if (end.result !== "failed") target.current = null;
					setMove({ ...end, engine });
					setRunning(false);
				},
			});
		} catch (err) {
			startMove.reset();
			setMove({ result: "failed", engine, error: err });
			setRunning(false);
		}
	};

	const apply = async (wanted, chosen = choices) => {
		target.current = wanted;
		setChoices(chosen);
		setError(null);
		setRunning(true);
		setStep("running");
		try {
			setResult(await applyMigration.mutateAsync({ token: token.current, ...chosen }));
		} catch (err) {
			setError(err);
			setStep("failed");
			setRunning(false);
			return;
		}
		token.current = null;
		setStep("result");
		if (wanted) await runMove();
		else setRunning(false);
	};

	const backToPreview = () => {
		forgetTarget();
		setStep("preview");
	};

	const startAgain = () => {
		forgetTarget();
		release();
		setOpened(null);
		setError(null);
		setStep("source");
	};

	const cancelButton = (
		<Button variant="ghost" onClick={close}>
			<T id="cancel" />
		</Button>
	);
	const loadError = status.error ?? database.error;
	let body;
	let footer = cancelButton;
	if (loadError && step === "source") body = <ErrorAlert error={loadError} />;
	else if (step === "source" && !(status.data && before)) body = <Loading noLogo />;
	else if (step === "source" && !status.data.available) {
		body = <T id="migration.not-available" data={{ reasons: reasonText(status.data.reasons, label) }} />;
	} else if (step === "source") {
		body = (
			<SourceStep
				folder={status.data.folder}
				progress={progress}
				busy={openMigration.isPending}
				error={error}
				onOpen={open}
			/>
		);
	} else if (step === "preview") {
		const asks = asksForDatabase(before);
		body = (
			<>
				<PreviewStep preview={opened.preview} choices={choices} onChange={setChoices} />
				{asks ? null : (
					<p className="mt-3 text-sm text-muted-foreground">
						<T
							id="migration.database.fixed"
							data={{ engine: intl.formatMessage({ id: `settings.database.engine.${before.engine}` }) }}
						/>
					</p>
				)}
			</>
		);
		footer = (
			<>
				{cancelButton}
				<Button color="primary" className="ms-auto" onClick={() => (asks ? setStep("database") : apply(null))}>
					<T id={asks ? "migration.next" : "migration.apply"} />
				</Button>
			</>
		);
	} else if (step === "running") {
		body = (
			<div className="py-3">
				<div className="mb-2 text-muted-foreground" role="status">
					<T id="migration.running" />
				</div>
				<Progress aria-label={intl.formatMessage({ id: "migration.title" })} />
			</div>
		);
		footer = null;
	} else if (step === "failed" && answerLost(error)) {
		body = (
			<ErrorAlert>
				<T id="migration.failed.answer-lost" />
			</ErrorAlert>
		);
		// no way back: a second takeover could run over the first one
		footer = (
			<>
				<Button variant="ghost" onClick={close}>
					<T id="action.close" />
				</Button>
				<Button color="primary" className="ms-auto" onClick={() => window.location.reload()}>
					<T id="settings.database.move.reload" />
				</Button>
			</>
		);
	} else if (step === "failed") {
		const withoutCustom = canRetryWithoutCustom(error, choices, opened.preview);
		body = (
			<>
				<ErrorAlert error={isExpired(error) ? EXPIRED : error} />
				{withoutCustom ? (
					<p className="mt-3">
						<T id="migration.failed.custom-nginx" />
					</p>
				) : null}
			</>
		);
		footer = (
			<>
				{cancelButton}
				{isExpired(error) ? (
					<Button className="ms-auto" onClick={startAgain}>
						<T id="migration.choose-again" />
					</Button>
				) : (
					<Button className="ms-auto" onClick={backToPreview}>
						<T id="migration.back" />
					</Button>
				)}
				{withoutCustom ? (
					<Button color="primary" onClick={() => apply(target.current, { ...choices, customNginx: false })}>
						<T id="migration.failed.without-custom" />
					</Button>
				) : null}
			</>
		);
	} else if (step === "result") {
		body = <ResultStep result={result} preview={opened.preview} move={move} busy={running} onRetryMove={runMove} />;
		footer = (
			<Button color="primary" className="ms-auto" onClick={close} disabled={running}>
				<T id="action.close" />
			</Button>
		);
	}

	const steps = before ? stepsFor(before) : [];
	const at = steps.indexOf(step);
	return (
		<AppModal show={visible} onHide={close} size="xl" backdrop="static" keyboard={!running}>
			<AppModal.Header closeButton={!running}>
				<AppModal.Title className="flex items-center gap-2">
					<PackageOpen className="size-5 shrink-0" aria-hidden="true" />
					<T id="migration.title" />
					{at === -1 ? null : (
						<span className="text-sm font-normal text-muted-foreground">
							<T id="migration.step" data={{ step: at + 1, steps: steps.length }} />
						</span>
					)}
				</AppModal.Title>
			</AppModal.Header>
			{step === "database" ? (
				<DatabaseStep
					refusals={opened.preview.serverRefusals}
					onBack={() => setStep("preview")}
					onApply={apply}
				/>
			) : (
				<>
					<AppModal.Body>{body}</AppModal.Body>
					{footer ? <AppModal.Footer>{footer}</AppModal.Footer> : null}
				</>
			)}
		</AppModal>
	);
});

export { showMigrationModal };
