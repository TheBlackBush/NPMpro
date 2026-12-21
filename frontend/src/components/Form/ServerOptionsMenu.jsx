import { SlidersHorizontalIcon } from "lucide-react";
import { useFormContext, useFormState } from "react-hook-form";
import { Button } from "src/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "src/components/ui/popover";
import { T } from "src/locale";
import { TextField } from "./FormField";
import { useFocusTarget, useReadOnly } from "./HookForm";
import { SwitchField } from "./SwitchField";

const optionPaths = (names) => [names.weight, names.maxFails, names.failTimeout, names.backup, names.down];

/**
 * The first message of one server's options (they sit in a popover, so the row shows it itself)
 *
 * @param   {Object} names  { weight, maxFails, failTimeout, backup, down } -> form paths
 * @returns {string|null}
 */
export function useServerOptionError(names) {
	const { getFieldState } = useFormContext();
	const paths = optionPaths(names);
	const formState = useFormState({ name: paths });
	for (const path of paths) {
		const message = getFieldState(path, formState).error?.message;
		if (message) return message;
	}
	return null;
}

/**
 * The options of one server (weight, max fails, fail timeout, backup, down) in a popover behind an icon button, drawn
 * in the error colour and described by the row's message while an option has an error; a refused save whose first
 * error is an option focuses the button. An owner that takes no servers (blocked) shows instead why the options do not
 * apply and one button that sets them back to the defaults. A view-only window shows no menu: the row's badges show
 * what differs from the defaults.
 *
 * @param {Object}   props
 * @param {Object}   props.names            { weight, maxFails, failTimeout, backup, down } -> form paths
 * @param {string}   props.label            the button's name ("Options of server 2")
 * @param {string}   [props.idSuffix]       makes the field ids of the row unique
 * @param {string}   [props.errorId]        the id of the row's option message, while it shows
 * @param {Function} [props.onActiveChange] called when Backup or Down changes (the method's message depends on them)
 * @param {string}   [props.blockedMessage] the owner takes no servers: why, shown with the reset button
 * @param {Function} [props.onReset]        sets the options back to the defaults (blocked)
 */
export function ServerOptionsMenu({ names, label, idSuffix = "", errorId, onActiveChange, blockedMessage, onReset }) {
	const { register } = useFormContext();
	const readOnly = useReadOnly();
	const focusRef = useFocusTarget(optionPaths(names));
	if (readOnly) return null;
	const id = (key) => `${key}-${idSuffix}`;
	return (
		<Popover>
			<PopoverTrigger asChild>
				<Button
					ref={focusRef}
					type="button"
					variant="ghost"
					size="icon"
					className="data-invalid:text-destructive"
					aria-label={label}
					aria-describedby={errorId}
					data-invalid={errorId ? "" : undefined}
					title={label}
				>
					<SlidersHorizontalIcon aria-hidden="true" />
				</Button>
			</PopoverTrigger>
			<PopoverContent align="end" collisionPadding={12} className="w-80">
				{blockedMessage ? (
					<>
						<p className="text-sm">{blockedMessage}</p>
						<Button type="button" variant="outline" size="sm" className="self-start" onClick={onReset}>
							<T id="upstream.reset-options" />
						</Button>
					</>
				) : (
					<>
						<TextField
							name={names.weight}
							id={id("serverWeight")}
							label={<T id="upstream.weight" />}
							className="mb-0"
							type="text"
							inputMode="numeric"
						/>
						<TextField
							name={names.maxFails}
							id={id("serverMaxFails")}
							label={<T id="upstream.max-fails" />}
							className="mb-0"
							type="text"
							inputMode="numeric"
						/>
						<TextField
							name={names.failTimeout}
							id={id("serverFailTimeout")}
							label={<T id="upstream.fail-timeout" />}
							className="mb-0"
							type="text"
							inputMode="numeric"
						/>
						<SwitchField
							id={id("serverBackup")}
							label={<T id="upstream.backup" />}
							hint={<T id="upstream.backup.hint" />}
							{...register(names.backup, { onChange: onActiveChange })}
						/>
						<SwitchField
							id={id("serverDown")}
							label={<T id="upstream.down" />}
							hint={<T id="upstream.down.hint" />}
							{...register(names.down, { onChange: onActiveChange })}
						/>
					</>
				)}
			</PopoverContent>
		</Popover>
	);
}
