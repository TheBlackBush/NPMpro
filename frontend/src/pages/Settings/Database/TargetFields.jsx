import { Info } from "lucide-react";
import { useFormContext, useWatch } from "react-hook-form";
import {
	PasswordField,
	SelectField,
	SettingLineNote,
	SwitchField,
	TextField,
	useRecheckDependent,
} from "src/components";
import { intl, T } from "src/locale";
import { changeEngine, ENGINES, initialTarget, targetErrors } from "src/modules/DatabaseMove";
import { numberInputValue } from "src/modules/FormFields";
import { translateErrors } from "src/modules/HookForm";
import { StatusAlert } from "../StatusAlert";

// every field of the target, for the test result that belongs to exactly these values
const TARGET_FIELDS = Object.keys(initialTarget());
// the fields with rules, hidden for SQLite (their messages go with them)
const SERVER_FIELDS = ["host", "port", "name", "user"];

// field errors as translated text
const validateTarget = (values) => translateErrors(targetErrors(values), intl);

// a field of the target on the form layer's TextField (its error shows once the field was left or a test was tried)
function InputField({ name, id, labelId, line = "inline", required, registerOptions, ...inputProps }) {
	return (
		<TextField
			{...inputProps}
			name={name}
			id={id}
			label={<T id={labelId} />}
			required={required}
			line={line}
			registerOptions={registerOptions}
		/>
	);
}

function SwitchRow({ name, id, labelId }) {
	const { register } = useFormContext();
	return <SwitchField line {...register(name)} id={id} label={<T id={labelId} />} />;
}

function ServerFields({ baseId }) {
	const [engine, sslEnabled] = useWatch({ name: ["engine", "sslEnabled"] });
	return (
		<>
			<InputField
				name="host"
				id={`${baseId}-host`}
				labelId="settings.database.host"
				required
				autoComplete="off"
				spellCheck={false}
			/>
			<InputField
				name="port"
				id={`${baseId}-port`}
				labelId="settings.database.port"
				// a number, as changeEngine compares it with the engines' default ports
				registerOptions={{ setValueAs: numberInputValue }}
				type="number"
				min={1}
				max={65_535}
			/>
			<InputField
				name="name"
				id={`${baseId}-name`}
				labelId="settings.database.name"
				required
				autoComplete="off"
				spellCheck={false}
			/>
			<InputField
				name="user"
				id={`${baseId}-user`}
				labelId="settings.database.user"
				required
				autoComplete="off"
				spellCheck={false}
			/>
			<PasswordField
				line="block"
				name="password"
				id={`${baseId}-password`}
				label={<T id="settings.database.password" />}
				autoComplete="new-password"
			/>
			<SwitchRow name="sslEnabled" id={`${baseId}-ssl`} labelId="settings.database.ssl" />
			{engine === "mysql" && sslEnabled ? (
				<SwitchRow
					name="sslRejectUnauthorized"
					id={`${baseId}-ssl-reject`}
					labelId="settings.database.ssl.reject-unauthorized"
				/>
			) : null}
			{engine === "mysql" && sslEnabled ? (
				<SwitchRow
					name="sslVerifyIdentity"
					id={`${baseId}-ssl-identity`}
					labelId="settings.database.ssl.verify-identity"
				/>
			) : null}
		</>
	);
}

/**
 * The engine and the connection of a target database, as setting lines. Needs a form with the values of initialTarget()
 *
 * @param {Object}  props
 * @param {string}  props.baseId
 * @param {boolean} [props.sqliteNote]  what a move to SQLite means, under the engine
 */
function TargetFields({ baseId, sqliteNote = true }) {
	const { getValues, setValue, clearErrors } = useFormContext();
	const current = useWatch({ name: "engine" });
	const recheckPort = useRecheckDependent("port");

	// the port follows the engine while it is still the old engine's default; SQLite hides the server fields
	const onEngine = (event) => {
		const engine = event.target.value;
		setValue("port", changeEngine({ engine: current, port: getValues("port") }, engine).port, {
			shouldDirty: true,
		});
		recheckPort();
		if (engine === "sqlite") clearErrors(SERVER_FIELDS);
	};

	return (
		<>
			<SelectField
				line="inline"
				name="engine"
				id={`${baseId}-engine`}
				label={<T id="settings.database.engine" />}
				registerOptions={{ onChange: onEngine }}
			>
				{ENGINES.map((engine) => (
					<option key={engine} value={engine}>
						{intl.formatMessage({ id: `settings.database.engine.${engine}` })}
					</option>
				))}
			</SelectField>
			{current === "sqlite" ? null : <ServerFields baseId={baseId} />}
			{current === "sqlite" && sqliteNote ? (
				<SettingLineNote>
					<StatusAlert variant="info" icon={Info} id="settings.database.move.sqlite-note" />
				</SettingLineNote>
			) : null}
		</>
	);
}

export { TARGET_FIELDS, TargetFields, validateTarget };
