import { Command as CommandRoot, useCommandState } from "cmdk";
import { XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { TapTooltip } from "src/components/TapTooltip";
import { TruncatedText } from "src/components/TruncatedText";
import { Badge } from "src/components/ui/badge";
import { Button } from "src/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "src/components/ui/popover";
import { cn } from "src/lib/utils";
import { intl } from "src/locale";
import {
	appendEntries,
	commitsOnLeave,
	createFirstActive,
	partitionEntries,
	removeLast,
	toggleValue,
	WORD_ENTRIES,
} from "src/modules/Combobox";
import {
	ComboboxItems,
	CREATE_KEY,
	keepScroll,
	labelOf,
	listFor,
	optionKey,
	popoverClass,
	useElementId,
} from "./ComboboxParts";

// the cmdk value while no entry is highlighted: a key no item has. An empty value would make cmdk highlight the first
// item again as soon as items mount.
const NO_HIGHLIGHT = "none:";

/**
 * The text input of a multiple combobox, inside cmdk's root so its keys move through the list. cmdk renders no
 * input of its own here, so this one carries the combobox attributes, the active option included.
 */
function ChipsInput({ open, listElement, inputRef, ...props }) {
	// subscribed to the active option, so this renders again when it changes; after each render the id is read
	// from the listbox (cmdk gives its items their own ids). An unchanged id does not render again.
	useCommandState((state) => state.value);
	const [activeId, setActiveId] = useState(undefined);
	useLayoutEffect(() => {
		const item = open ? listElement?.querySelector('[cmdk-item][aria-selected="true"]') : null;
		setActiveId(item?.id || undefined);
	});
	return (
		<input
			ref={inputRef}
			type="text"
			role="combobox"
			aria-autocomplete="list"
			aria-haspopup="listbox"
			aria-expanded={open}
			aria-controls={open ? listElement?.id : undefined}
			aria-activedescendant={open ? activeId : undefined}
			autoComplete="off"
			autoCorrect="off"
			spellCheck={false}
			{...props}
		/>
	);
}

/**
 * A list of values as chips with a text input: typing filters the options (and, creatable, offers the typed value),
 * Enter or a comma adds, a pasted list adds every entry, Backspace in the empty input removes the last chip
 */
export function MultipleCombobox({
	id,
	inputRef,
	focusRef,
	value,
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
	createFirst,
	normalize,
	separators = WORD_ENTRIES,
	commitRef,
	onQueryChange,
	onBlur,
	aria,
	className,
	chipClassName,
	chipProps,
	chipLabel,
	checklist = false,
	footer,
	openRef,
}) {
	const values = Array.isArray(value) ? value : [];
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [active, setActive] = useState("");
	const [listElement, listRef] = useElementId();
	const anchorRef = useRef(null);
	const contentRef = useRef(null);
	const locked = disabled || readOnly;
	const listArgs = {
		options,
		values,
		multiple: true,
		creatable,
		isValidNew,
		getOptionLabel,
		getOptionValue,
		createText,
		filter,
		createFirst,
		checklist,
		normalize,
	};
	const list = listFor({ ...listArgs, query });
	// nothing to list: an empty creatable field (domain names) stays closed until something is typed
	const hasContent = loading || list.keys.length > 0 || query.trim() !== "";
	const shown = open && hasContent && !locked;
	const listKeys = list.keys.join("\u0000");
	// createFirst: only "Add ..." or the option that is exactly the typed text is highlighted, so Enter adds exactly
	// the typed text; with neither, nothing is (Enter then commits the text with the field's own checks)
	const highlightOf = (shownList, text) =>
		createFirstActive({
			keys: shownList.keys,
			createKey: CREATE_KEY,
			items: shownList.items,
			query: text,
			getLabel: getOptionLabel,
			getValue: getOptionValue,
			keyOf: optionKey,
		}) || NO_HIGHLIGHT;
	const firstActive = createFirst ? highlightOf(list, query) : "";
	// the options arrive from the caller one render after the typed text, so the highlight follows the list shown
	// biome-ignore lint/correctness/useExhaustiveDependencies: listKeys is the shown list, a new one resets the highlight
	useEffect(() => {
		if (createFirst) setActive(firstActive);
	}, [createFirst, listKeys, firstActive]);

	const changeQuery = (text) => {
		setQuery(text);
		onQueryChange?.(text);
	};
	const typed = (text) => {
		changeQuery(text);
		const next = listFor({ ...listArgs, query: text });
		setActive(createFirst ? highlightOf(next, text) : (next.keys[0] ?? ""));
		if (!locked) setOpen(true);
	};
	// an arrow key with nothing highlighted (createFirst) or on the closed list: the first entry
	const highlightFirst = () => setActive(list.keys[0] ?? "");
	// add the valid entries of a text; the others stay in the input to be corrected
	const commit = (text) => {
		// each entry is checked against the values plus the entries accepted before it, so a pasted list cannot
		// pass a limit of the field (the tags' 10) that every entry alone would keep
		let held = values;
		const { accepted, rejected } = partitionEntries(
			text,
			(entry) => {
				if (isValidNew && !isValidNew(entry, held)) return false;
				held = appendEntries(held, [entry], { normalize });
				return true;
			},
			separators,
		);
		const next = appendEntries(values, accepted, { normalize });
		if (next.length !== values.length) onChange(next);
		typed(rejected.join(separators.join));
		if (rejected.length === 0) setOpen(false);
		return rejected;
	};
	// whether the typed text becomes an entry on leaving the field or on a save: in a checklist with rows for it, the
	// text is a filter and only Enter adds it
	const leaveCommits = () => commitsOnLeave({ text: query, creatable, locked, checklist, listed: list.items.length });
	// the form commits typed text before a save (HookForm's usePendingEntry): the refused parts, none without text
	useLayoutEffect(() => {
		if (!commitRef) return;
		commitRef.current = () => (leaveCommits() ? commit(query) : []);
	});
	// the caller opens the list from outside (Load domains after its answer)
	useLayoutEffect(() => {
		if (!openRef) return;
		openRef.current = () => {
			if (locked) return;
			setOpen(true);
			focusRef.current?.focus();
		};
		return () => {
			openRef.current = null;
		};
	});
	const pick = (option) => {
		const picked = getOptionValue(option);
		if (checklist) {
			// a ticked row is unticked, the list stays open and the input keeps the focus; the filter text goes, so it
			// is never taken for a typed name
			onChange(toggleValue(values, picked, normalize));
			changeQuery("");
			focusRef.current?.focus();
			return;
		}
		if (!values.includes(picked)) onChange([...values, picked]);
		changeQuery("");
		setOpen(false);
		focusRef.current?.focus();
	};
	const remove = (index) => {
		onChange(values.filter((_, i) => i !== index));
		focusRef.current?.focus();
	};

	const onKeyDown = (event) => {
		// keys that confirm an input method's composition (Enter, a comma in Japanese or Chinese) are not ours
		if (locked || event.nativeEvent.isComposing || event.keyCode === 229) return;
		const key = event.key;
		const highlighted = shown && list.keys.includes(active);
		if (key === "Home" || key === "End") {
			// the caret moves in the text, cmdk must not take these keys
			event.stopPropagation();
		} else if ((key === "ArrowDown" || key === "ArrowUp") && !(shown && highlighted)) {
			event.preventDefault();
			event.stopPropagation();
			if (!shown) typed(query);
			highlightFirst();
		} else if (key === "Enter" && !highlighted) {
			// no option to choose: add what was typed (creatable), or open the list
			event.preventDefault();
			event.stopPropagation();
			if (creatable && query.trim() !== "") commit(query);
			else typed(query);
		} else if (key === "," && creatable) {
			event.preventDefault();
			commit(query);
		} else if (key === "Backspace" && query === "" && values.length > 0) {
			event.preventDefault();
			onChange(removeLast(values));
		} else if (key === "Tab" && shown) {
			setOpen(false);
		}
	};
	const onPaste = (event) => {
		const text = event.clipboardData?.getData("text") ?? "";
		if (!(creatable && separators.paste.test(text)) || locked) return;
		event.preventDefault();
		commit(`${query}${separators.join}${text}`);
	};
	const onInputBlur = (event) => {
		// a tap on the list (touch browsers may move the focus there): the item's click still has to arrive
		if (contentRef.current?.contains(event.relatedTarget)) return;
		// a typed value is not lost when the user moves on (to Save); a checklist's filter text is not a value
		if (leaveCommits()) commit(query);
		setOpen(false);
		onBlur?.(event);
	};

	return (
		<CommandRoot shouldFilter={false} value={active} onValueChange={setActive} className={cn("w-full", className)}>
			<Popover open={shown} onOpenChange={setOpen}>
				<PopoverAnchor asChild>
					{/* a click on the box (between chips) puts the caret in the input, as in a text field */}
					{/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/noNoninteractiveElementInteractions lint/a11y/useKeyWithClickEvents: a pointer convenience only, the input inside is the keyboard target */}
					<div
						ref={anchorRef}
						data-slot="combobox-chips"
						data-disabled={disabled ? "" : undefined}
						className={cn(
							"flex min-h-8 w-full min-w-0 cursor-text flex-wrap items-center gap-1 rounded-lg border border-input bg-transparent px-1.5 py-1 text-base transition-colors md:text-sm dark:bg-input/30",
							"focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
							"has-aria-invalid:border-destructive has-aria-invalid:ring-3 has-aria-invalid:ring-destructive/20 dark:has-aria-invalid:border-destructive/50",
							"data-disabled:cursor-not-allowed data-disabled:bg-input/50 data-disabled:opacity-50",
						)}
						onClick={(event) => {
							if (event.target === event.currentTarget) focusRef.current?.focus();
						}}
					>
						{values.map((entry, index) => {
							const label = chipLabel
								? chipLabel(entry)
								: labelOf(entry, options, getOptionLabel, getOptionValue);
							const { srText, ...extra } = chipProps?.(entry) ?? {};
							return (
								<Badge
									key={String(entry)}
									variant="secondary"
									data-window-start-skip=""
									{...extra}
									className={cn(
										"h-6 max-w-full gap-0.5 pr-0.5 text-sm font-normal",
										chipClassName?.(entry),
									)}
								>
									<TruncatedText>{label}</TruncatedText>
									{srText ? <span className="sr-only">{srText}</span> : null}
									{locked ? null : (
										<TapTooltip
											content={intl.formatMessage({ id: "combobox.remove" }, { value: label })}
											tap={false}
										>
											<Button
												type="button"
												variant="ghost"
												size="icon-xs"
												className="size-6 rounded-full"
												aria-label={intl.formatMessage(
													{ id: "combobox.remove" },
													{ value: label },
												)}
												onClick={() => remove(index)}
											>
												<XIcon aria-hidden="true" />
											</Button>
										</TapTooltip>
									)}
								</Badge>
							);
						})}
						<ChipsInput
							open={shown}
							listElement={listElement}
							inputRef={inputRef}
							id={id}
							{...aria}
							value={query}
							disabled={disabled}
							readOnly={readOnly}
							placeholder={values.length === 0 ? placeholder : undefined}
							className="h-6 min-w-24 flex-1 bg-transparent px-1 outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed"
							onChange={(event) => typed(event.target.value)}
							onClick={() => (locked ? undefined : typed(query))}
							onKeyDown={onKeyDown}
							onPaste={onPaste}
							onBlur={onInputBlur}
						/>
					</div>
				</PopoverAnchor>
				<PopoverContent
					ref={contentRef}
					align="start"
					className={popoverClass}
					// the input keeps the focus: the list is only pointed at (aria-activedescendant)
					onOpenAutoFocus={(event) => event.preventDefault()}
					onCloseAutoFocus={(event) => event.preventDefault()}
					onInteractOutside={(event) => {
						if (anchorRef.current?.contains(event.target)) event.preventDefault();
					}}
					onMouseDown={(event) => event.preventDefault()}
					{...keepScroll}
				>
					<ComboboxItems
						list={list}
						listRef={listRef}
						selectedKey={null}
						loading={loading}
						emptyText={emptyText}
						query={query}
						renderOption={renderOption}
						getOptionLabel={getOptionLabel}
						getOptionValue={getOptionValue}
						createFirst={createFirst}
						checklist={checklist}
						onPick={pick}
						onCreate={() => {
							commit(query);
							focusRef.current?.focus();
						}}
					/>
					{footer ? <div className="border-t px-3 py-2 text-sm text-muted-foreground">{footer}</div> : null}
				</PopoverContent>
			</Popover>
		</CommandRoot>
	);
}
