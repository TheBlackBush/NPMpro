import { SlidersHorizontalIcon } from "lucide-react";
import { useFormContext, useFormState } from "react-hook-form";
import { Button } from "src/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "src/components/ui/popover";
import { intl, T } from "src/locale";
import { TextField } from "./FormField";
import { useReadOnly } from "./HookForm";
import { SwitchField } from "./SwitchField";

/**
 * The first message of the number fields of one server's options (they sit in a popover, so the row shows it itself)
 *
 * @param   {Object} names  { weight, maxFails, failTimeout, backup, down } -> form paths
 * @returns {string|null}
 */
export function useServerOptionError(names) {
	const { getFieldState } = useFormContext();
	const paths = [names.weight, names.maxFails, names.failTimeout];
	const formState = useFormState({ name: paths });
	for (const path of paths) {
		const message = getFieldState(path, formState).error?.message;
		if (message) return message;
	}
	return null;
}

/**
 * The options of one server (weight, max fails, fail timeout, backup, down) in a popover behind an icon button, marked
 * invalid while an option has an error. A view-only window shows no menu: the row's badges show what differs from the
 * defaults.
 *
 * @param {Object}  props
 * @param {Object}  props.names       { weight, maxFails, failTimeout, backup, down } -> form paths
 * @param {string}  [props.idSuffix]  makes the field ids of the row unique
 * @param {boolean} [props.invalid]   an option has an error
 * @param {Function} [props.onActiveChange]  called when Backup or Down changes (the method's message depends on them)
 */
export function ServerOptionsMenu({ names, idSuffix = "", invalid = false, onActiveChange }) {
	const { register } = useFormContext();
	const readOnly = useReadOnly();
	if (readOnly) return null;
	const id = (key) => `${key}-${idSuffix}`;
	const label = intl.formatMessage({ id: "upstream.server-options" });
	return (
		<Popover>
			<PopoverTrigger asChild>
				<Button
					type="button"
					variant="ghost"
					size="icon"
					className="aria-invalid:text-destructive"
					aria-label={label}
					aria-invalid={invalid || undefined}
					title={label}
				>
					<SlidersHorizontalIcon aria-hidden="true" />
				</Button>
			</PopoverTrigger>
			<PopoverContent align="end" collisionPadding={12} className="w-80">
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
			</PopoverContent>
		</Popover>
	);
}
