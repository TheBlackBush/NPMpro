import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { cancelMigration, getDatabase } from "src/api/backend";
import { Button, ErrorAlert, Loading } from "src/components";
import { Progress } from "src/components/ui/progress";
import { useApplyMigration, useDatabase, useMigrationStatus, useOpenMigration, useStartDatabaseMove } from "src/hooks";
import { intl, T } from "src/locale";
import {
	answerLost,
	asksForDatabase,
	canRetryWithoutCustom,
	findLostMove,
	isExpired,
	reasonText,
	stepsFor,
	takeoverError,
} from "src/modules/Migration";
import { showDatabaseMoveModal } from "../DatabaseMoveModal";
import { DatabaseStep } from "./DatabaseStep";
import { PreviewStep } from "./PreviewStep";
import { ResultStep } from "./ResultStep";
import { SourceStep } from "./SourceStep";

const label = (id) => intl.formatMessage({ id });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The takeover of an older installation: source, preview, database, result. Nothing changes before the takeover is
 * started; leaving before that removes the uploaded files from the server.
 *
 * @param {Object}   props
 * @param {Object}   props.frame    what it is shown in, the same object on every render: { Frame, Body, Footer, page };
 *                                  page: a page of its own (the setup) and not a window over another page
 * @param {boolean}  [props.show]   for a window
 * @param {Function} props.onClose  the user leaves, before or after the takeover
 */
function MigrationWizard({ frame, show, onClose }) {
	const { Frame, Body, Footer, page } = frame;
	const queryClient = useQueryClient();
	const status = useMigrationStatus();
	// fetched once: after the takeover and the move the steps must not change under the result
	const database = useDatabase({ staleTime: Number.POSITIVE_INFINITY });
	const openMigration = useOpenMigration();
	const applyMigration = useApplyMigration();
	const startMove = useStartDatabaseMove();
	const [step, setStep] = useState("source");
	const [project, setProject] = useState("npm");
	const [progress, setProgress] = useState(null);
	const [error, setError] = useState(null);
	const [opened, setOpened] = useState(null);
	const [choices, setChoices] = useState({ users: true, customNginx: true });
	const [result, setResult] = useState(null);
	const [move, setMove] = useState(null);
	const [running, setRunning] = useState(false);
	// a server was chosen and the takeover got no answer: nothing was moved to it
	const [unmoved, setUnmoved] = useState(false);
	const shownError = useMemo(() => takeoverError(error), [error]);
	const titleRef = useRef(null);
	const focused = useRef(step);
	// what the first answer said: a later one describes the instance after the takeover
	const [before, setBefore] = useState(null);
	if (before === null && database.data) setBefore(database.data);
	// the target holds the password: only here, and only until the move is done
	const target = useRef(null);
	const token = useRef(null);
	const closed = useRef(false);
	const unmounted = useRef(false);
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
	useEffect(() => {
		unmounted.current = false;
		return () => {
			unmounted.current = true;
			target.current = null;
		};
	}, []);
	// a window takes the focus itself; on a page the form before this one is gone, and the focus with it
	useEffect(() => {
		if (page) titleRef.current?.focus();
	}, [page]);
	// a new step is announced by the focus on the title; the error of a failed one takes it itself
	useEffect(() => {
		if (focused.current === step) return;
		focused.current = step;
		if (step !== "failed") titleRef.current?.focus();
	}, [step]);
	const close = () => {
		if (running) return;
		closed.current = true;
		forgetTarget();
		abort.current?.abort();
		release();
		// the takeover may have run without an answer: the other pages are read again
		if (step === "failed" && answerLost(error)) void queryClient.invalidateQueries();
		onClose();
	};
	// the wizard is outside the router: the page is loaded
	const goTo = (path) => {
		close();
		window.location.assign(path);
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

	const followMove = (engine, moveId) =>
		showDatabaseMoveModal({
			status: before,
			// the window follows a started move and needs no more than the engine
			target: { engine },
			moveId,
			onEnd: (end) => {
				// only a failed move is offered again
				if (end.result !== "failed") target.current = null;
				setMove({ ...end, engine });
				setRunning(false);
			},
		});

	// the move may run, or be done, although its request got no answer
	const findMove = async (engine) => {
		const found = await findLostMove({ engine, read: getDatabase, wait: sleep, stopped: () => unmounted.current });
		if (!found) return;
		if (found.moveId) {
			queryClient.setQueryData(["database-move"], { move: found.database.move });
			followMove(engine, found.moveId);
			return;
		}
		target.current = null;
		setMove({ result: found.result, engine });
		setRunning(false);
	};

	const runMove = async () => {
		const { engine } = target.current;
		setRunning(true);
		try {
			const { id } = await startMove.mutateAsync(target.current);
			startMove.reset();
			followMove(engine, id);
		} catch (err) {
			startMove.reset();
			if (answerLost(err)) {
				await findMove(engine);
				return;
			}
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
			if (answerLost(err)) {
				setUnmoved(Boolean(wanted));
				forgetTarget();
			}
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
		<Button key="cancel" variant="ghost" onClick={close}>
			<T id={page ? "migration.skip" : "cancel"} />
		</Button>
	);
	const loadError = status.error ?? database.error;
	let body;
	let footer = cancelButton;
	if (page && step === "source") {
		footer = (
			<>
				{status.data?.available ? (
					<span className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground">
						<T id="migration.later" />
					</span>
				) : null}
				<Button key="skip" className="ms-auto" onClick={close}>
					<T id="migration.skip.open" />
				</Button>
			</>
		);
	}
	const closeLabel = <T id={page ? "migration.open" : "action.close"} />;
	if (loadError && step === "source") body = <ErrorAlert error={loadError} />;
	else if (step === "source" && !(status.data && before)) body = <Loading noLogo />;
	else if (step === "source" && !status.data.available) {
		body = (
			<>
				<p className="mb-3">
					<T id="migration.not-available" data={{ reasons: reasonText(status.data.reasons, label) }} />
				</p>
				<Button onClick={() => goTo("/settings/backup")}>
					<T id="migration.link.backup" />
				</Button>
			</>
		);
	} else if (step === "source") {
		body = (
			<SourceStep
				project={project}
				onProject={setProject}
				folder={status.data.folder}
				progress={progress}
				busy={openMigration.isPending}
				error={shownError}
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
				{/* for a wrong file: the opened files are dropped, the chosen project stays */}
				<Button key="back" className="ms-auto" onClick={startAgain}>
					<T id="migration.back" />
				</Button>
				<Button key="next" color="primary" onClick={() => (asks ? setStep("database") : apply(null))}>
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
				{unmoved ? (
					<div className="mt-1">
						<T id="migration.failed.not-moved" />
					</div>
				) : null}
			</ErrorAlert>
		);
		// no way back: a second takeover could run over the first one
		footer = (
			<>
				<Button key="close" variant="ghost" onClick={close}>
					{closeLabel}
				</Button>
				<Button key="reload" color="primary" className="ms-auto" onClick={() => window.location.reload()}>
					<T id="settings.database.move.reload" />
				</Button>
			</>
		);
	} else if (step === "failed") {
		const withoutCustom = canRetryWithoutCustom(error, choices, opened.preview);
		body = (
			<>
				<ErrorAlert error={shownError} />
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
					<Button key="again" className="ms-auto" onClick={startAgain}>
						<T id="migration.choose-again" />
					</Button>
				) : (
					<Button key="back" className="ms-auto" onClick={backToPreview}>
						<T id="migration.back" />
					</Button>
				)}
				{withoutCustom ? (
					<Button
						key="without"
						color="primary"
						onClick={() => apply(target.current, { ...choices, customNginx: false })}
					>
						<T id="migration.failed.without-custom" />
					</Button>
				) : null}
			</>
		);
	} else if (step === "result") {
		body = (
			<ResultStep
				result={result}
				preview={opened.preview}
				choices={choices}
				headed={page}
				move={move}
				busy={running}
				onRetryMove={runMove}
				onOpenDatabase={() => goTo("/settings/database")}
				onUsernamesSaved={() => titleRef.current?.focus()}
			/>
		);
		footer = (
			<Button key="done" color="primary" className="ms-auto" onClick={close} disabled={running}>
				{closeLabel}
			</Button>
		);
	}

	const steps = before ? stepsFor(before) : [];
	const at = steps.indexOf(step);
	return (
		<Frame
			show={show}
			step={step}
			number={at === -1 ? null : { step: at + 1, steps: steps.length }}
			running={running}
			titleRef={titleRef}
			onClose={close}
		>
			{step === "database" ? (
				<DatabaseStep
					frame={frame}
					refusals={opened.preview.serverRefusals}
					onBack={() => setStep("preview")}
					onSkip={page ? close : null}
					onApply={apply}
				/>
			) : (
				<>
					<Body>{body}</Body>
					{footer ? <Footer>{footer}</Footer> : null}
				</>
			)}
		</Frame>
	);
}

export { MigrationWizard };
