import { useCallback, useId, useRef } from "react";
import { isEmptyValue } from "src/modules/Combobox";
import { joinIds } from "src/modules/FormFields";
import { MultipleCombobox } from "./ComboboxMultiple";
import { defaultLabel, defaultNormalize, defaultValue } from "./ComboboxParts";
import { SingleCombobox } from "./ComboboxSingle";

/**
 * A searchable choice on Popover and Command (WAI-ARIA combobox): one value (a button that opens the list) or, with
 * multiple, a list of values as chips with a text input. creatable lets the user add values the options do not list.
 * The list is portalled as a Radix layer above a window, so Escape closes only the list. Spread FormField's control
 * on it, or pass invalid and describedBy.
 *
 * @param {Object}   props
 * @param {string}   [props.id]              the control's id
 * @param {*}        props.value             the option value or null; an array with multiple
 * @param {Function} props.onChange          single: (value, option|null), null when cleared, option null when
 *                                           created; multiple: (values)
 * @param {Object[]} [props.options]         { value, label, disabled, ...data }
 * @param {boolean}  [props.multiple]
 * @param {boolean}  [props.creatable]
 * @param {boolean}  [props.clearable]       single: a clear button (and Backspace or Delete on the button)
 * @param {boolean}  [props.searchable]      single: the search box, true by default
 * @param {boolean}  [props.loading]         shows "loading" instead of the empty text
 * @param {string}   [props.placeholder]
 * @param {boolean}  [props.disabled]
 * @param {boolean}  [props.readOnly]        no opening, no chip remove buttons
 * @param {Function} [props.renderOption]    (option) => the row in the list
 * @param {Function} [props.getOptionLabel]  (option) => label, for filtering and display
 * @param {Function} [props.getOptionValue]  (option) => its value
 * @param {string|Function} [props.emptyText]   or (query) => text
 * @param {string|Function} [props.createText]  or (query) => text
 * @param {Function} [props.isValidNew]      (query, values) => whether a typed value may be added
 * @param {boolean}  [props.filter]         true by default; false: the options already answer the query (the caller
 *                                           filters them) and are listed as given. An option may carry groupLabel:
 *                                           consecutive options with one label are listed under that heading
 * @param {boolean}  [props.createFirst]     multiple and creatable: "Add ..." is the first entry and the highlighted one;
 *                                           without it only an option that is exactly the typed text is highlighted,
 *                                           else none, so Enter adds what was typed (createFirstActive)
 * @param {Function} [props.normalize]       multiple: (entry) => the form two entries are compared in
 * @param {Object}   [props.separators]      multiple: WORD_ENTRIES (default, spaces and commas separate) or
 *                                           LINE_ENTRIES (only commas and line breaks: entries may hold spaces)
 * @param {Object}   [props.commitRef]       creatable: its current is set to () => refused parts, which
 *                                           adds the typed text as values (as Enter does) for a save
 * @param {Function} [props.onQueryChange]   (text) after the typed text changed (single: the search box, "" when it closes)
 * @param {boolean}  [props.invalid]
 * @param {string}   [props.describedBy]
 * @param {Function} [props.onBlur]
 * @param {string}   [props.name]            a hidden input with the value (comma separated with multiple)
 * @param {*}        [props.ref]             the button or the input (react-hook-form focuses it)
 * @param {Function} [props.chipClassName]   multiple: (value) => extra classes of that value's chip
 * @param {Function} [props.chipProps]       multiple: (value) => extra attributes of that value's chip; srText is shown to
 *                                           screen readers only
 * @param {Function} [props.chipLabel]       multiple: (value) => the text of that value's chip (default: its label)
 * @param {boolean}  [props.checklist]       multiple: the options already chosen stay listed with a ticked box, a pick
 *                                           removes or adds its value, and the list stays open (the input keeps the focus)
 * @param {*}        [props.footer]          multiple: a note under the open list (not an option)
 * @param {Object}   [props.openRef]         multiple: its current is set to () => void, which opens the list and focuses
 *                                           the input
 * @param {string}   [props.className]       of the wrapper
 */
export function Combobox({
	id,
	ref,
	value,
	onChange,
	options = [],
	multiple = false,
	creatable = false,
	clearable = false,
	searchable = true,
	loading = false,
	placeholder,
	disabled = false,
	readOnly = false,
	renderOption,
	getOptionLabel = defaultLabel,
	getOptionValue = defaultValue,
	emptyText,
	createText,
	isValidNew,
	filter = true,
	createFirst = false,
	normalize = defaultNormalize,
	separators,
	commitRef,
	onQueryChange,
	invalid,
	describedBy,
	onBlur,
	name,
	className,
	chipClassName,
	chipProps,
	chipLabel,
	checklist = false,
	footer,
	openRef,
	...rest
}) {
	const ownId = useId();
	// the control itself, for focusing it after a chip is removed; ref also goes to the caller (react-hook-form)
	const focusRef = useRef(null);
	const inputRef = useCallback(
		(node) => {
			focusRef.current = node;
			if (typeof ref === "function") ref(node);
			else if (ref) ref.current = node;
		},
		[ref],
	);
	const aria = {
		...rest,
		"aria-invalid": invalid ? "true" : rest["aria-invalid"],
		"aria-describedby": joinIds(rest["aria-describedby"], describedBy),
	};
	const shared = {
		id: id ?? ownId,
		inputRef,
		focusRef,
		onChange,
		options,
		creatable,
		placeholder,
		disabled,
		readOnly,
		loading,
		renderOption,
		getOptionLabel,
		getOptionValue,
		emptyText,
		createText,
		isValidNew,
		filter,
		onBlur,
		aria,
		className,
	};
	const hidden = multiple ? (Array.isArray(value) ? value.join(",") : "") : isEmptyValue(value) ? "" : String(value);
	return (
		<>
			{multiple ? (
				<MultipleCombobox
					{...shared}
					value={value}
					createFirst={createFirst}
					normalize={normalize}
					separators={separators}
					commitRef={commitRef}
					onQueryChange={onQueryChange}
					chipClassName={chipClassName}
					chipProps={chipProps}
					chipLabel={chipLabel}
					checklist={checklist}
					footer={footer}
					openRef={openRef}
				/>
			) : (
				<SingleCombobox
					{...shared}
					value={value}
					clearable={clearable}
					searchable={searchable}
					onQueryChange={onQueryChange}
					commitRef={commitRef}
				/>
			)}
			{name ? <input type="hidden" name={name} value={hidden} /> : null}
		</>
	);
}
