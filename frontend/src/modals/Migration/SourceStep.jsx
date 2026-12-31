import { FolderInput, Upload } from "lucide-react";
import { useId, useRef } from "react";
import { ApiErrorContent, Button, ErrorAlert, FormField } from "src/components";
import { AppSelect } from "src/components/AppSelect";
import { CodeBox } from "src/components/CodeBox";
import { Progress } from "src/components/ui/progress";
import { intl, T } from "src/locale";
import { needsServerGuide, PROJECTS } from "src/modules/Migration";

// a part of the command inside a sentence: it never breaks over two lines
const inline = (text) => <code className="font-mono whitespace-nowrap">{text}</code>;

// a long text in a narrow window breaks inside the button
const WRAPS = "h-auto min-h-8 max-w-full py-1 whitespace-normal";

/**
 * The first step: the command that packs the old installation, the upload, and the mounted folder when there is one
 *
 * @param {Object}    props
 * @param {string}    props.project   key of PROJECTS, kept by the window so that Back returns to it
 * @param {Function}  props.onProject (key) => void
 * @param {boolean}   props.folder    whether /import/data is mounted
 * @param {?number}   props.progress  0 to 1 while the file is sent, null otherwise
 * @param {boolean}   props.busy
 * @param {unknown}   props.error
 * @param {Function}  props.onOpen    (file or undefined) => void, without a file the folder is read
 */
function SourceStep({ project, onProject, folder, progress, busy, error, onOpen }) {
	const baseId = useId();
	const input = useRef(null);
	const { command, file, guide } = PROJECTS[project];
	const onFile = (event) => {
		const [chosen] = event.target.files;
		// the same file can be chosen again after an error
		event.target.value = "";
		if (chosen) onOpen(chosen);
	};

	if (busy) {
		const sending = progress !== null && progress < 1;
		return (
			<div className="py-3">
				<div className="mb-2 text-muted-foreground" role="status">
					{sending ? (
						<T id="settings.backup.uploading" data={{ percent: Math.round(progress * 100) }} />
					) : (
						<T id="migration.reading" />
					)}
				</div>
				<Progress
					value={sending ? Math.round(progress * 100) : undefined}
					aria-label={intl.formatMessage({ id: "migration.title" })}
				/>
			</div>
		);
	}
	return (
		<>
			{needsServerGuide(error) ? (
				<ErrorAlert className="mb-3">
					<ApiErrorContent error={error} />
					<a href={guide} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
						<T id="migration.link.wiki" />
					</a>
				</ErrorAlert>
			) : (
				<ErrorAlert error={error} className="mb-3" />
			)}
			<p className="mb-3">
				<T id="migration.source.intro" />
			</p>
			<FormField id={`${baseId}-project`} label={<T id="migration.source.project" />}>
				{(control) => (
					<AppSelect
						{...control}
						value={project}
						onValueChange={onProject}
						options={Object.entries(PROJECTS).map(([value, { name }]) => ({ value, label: name }))}
					/>
				)}
			</FormField>
			<p className="mb-2 text-sm text-muted-foreground">
				<T
					id="migration.source.command"
					data={{ file, stop: inline("docker stop"), volumes: inline("--volumes-from") }}
				/>
			</p>
			<CodeBox
				text={command}
				wrap="scroll"
				label={intl.formatMessage({ id: "migration.source.command-label" })}
				aria-label={intl.formatMessage({ id: "migration.source.command-label" })}
			/>
			<div className="mt-4 flex flex-wrap gap-2">
				<Button color="primary" className={WRAPS} onClick={() => input.current?.click()}>
					<Upload aria-hidden="true" />
					<T id="migration.source.upload" />
				</Button>
				{folder ? (
					<Button className={WRAPS} onClick={() => onOpen()}>
						<FolderInput aria-hidden="true" />
						<T id="migration.source.folder" />
					</Button>
				) : null}
			</div>
			<input
				ref={input}
				type="file"
				accept=".tar,.tgz,.gz"
				className="hidden"
				aria-label={intl.formatMessage({ id: "migration.source.upload" })}
				onChange={onFile}
			/>
		</>
	);
}

export { SourceStep };
