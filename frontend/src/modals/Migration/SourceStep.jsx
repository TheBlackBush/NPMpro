import { FolderInput, Upload } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button, ErrorAlert, FormField } from "src/components";
import { AppSelect } from "src/components/AppSelect";
import { CodeBox } from "src/components/CodeBox";
import { Progress } from "src/components/ui/progress";
import { intl, T } from "src/locale";
import { PROJECTS } from "src/modules/Migration";

/**
 * The first step: the command that packs the old installation, the upload, and the mounted folder when there is one
 *
 * @param {Object}    props
 * @param {boolean}   props.folder    whether /import/data is mounted
 * @param {?number}   props.progress  0 to 1 while the file is sent, null otherwise
 * @param {boolean}   props.busy
 * @param {unknown}   props.error
 * @param {Function}  props.onOpen    (file or undefined) => void, without a file the folder is read
 */
function SourceStep({ folder, progress, busy, error, onOpen }) {
	const baseId = useId();
	const [project, setProject] = useState("npm");
	const input = useRef(null);
	const { command, file } = PROJECTS[project];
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
			<ErrorAlert error={error} className="mb-3" />
			<p className="mb-3">
				<T id="migration.source.intro" />
			</p>
			<FormField id={`${baseId}-project`} label={<T id="migration.source.project" />}>
				{(control) => (
					<AppSelect
						{...control}
						value={project}
						onValueChange={setProject}
						options={Object.entries(PROJECTS).map(([value, { name }]) => ({ value, label: name }))}
					/>
				)}
			</FormField>
			<p className="mb-2 text-sm text-muted-foreground">
				<T id="migration.source.command" data={{ file }} />
			</p>
			<CodeBox
				text={command}
				wrap="scroll"
				label={intl.formatMessage({ id: "migration.source.command-label" })}
				aria-label={intl.formatMessage({ id: "migration.source.command-label" })}
			/>
			<div className="mt-4 flex flex-wrap gap-2">
				<Button color="primary" onClick={() => input.current?.click()}>
					<Upload aria-hidden="true" />
					<T id="migration.source.upload" />
				</Button>
				{folder ? (
					<Button onClick={() => onOpen()}>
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
