import { useEffect, useRef } from "react";
import { Button } from "src/components/Button";
import { RadioGroup, RadioGroupItem } from "src/components/ui/radio-group";
import { intl, T } from "src/locale";
import { choiceText, MODES } from "src/modules/HostDnsChoice";

const NOTE = "text-sm text-muted-foreground";

/**
 * The Create record cell of a name under a wildcard or over another record (spec Part 4, D12). The kinds are those of
 * cellChoice: pick (a new host: Use the wildcard or Own record), to-own and adopt (Convert to own record, then Undo),
 * no-adopt (only a note), to-wildcard (Convert to wildcard, then Undo) and kept-adopted (only the note under the
 * plain box, which the tab draws). The focus moves from Convert to Undo and back after a click in this cell.
 *
 * @param {Object} props
 * @param {string} props.id  the cell's id stem
 * @param {string} props.name
 * @param {Object} props.choice  cellChoice
 * @param {Object} [props.entry]  the name's tick (an entry with mode wildcard is no tick)
 * @param {string|null} [props.converting]  the entry's mode
 * @param {Object} [props.plan]  the name's plan entry
 * @param {boolean} [props.disabled]
 * @param {(name: string, mode: string) => void} props.onTick  ticks the name with a mode (probes)
 * @param {(name: string) => void} props.onUntick
 * @param {(name: string, mode: string|undefined, existed: boolean) => void} props.onMode  sets the mode of a kept
 *        name without a probe; existed: whether the form had an entry before the choice
 */
export function HostDnsChoiceCell({ id, name, choice, entry, converting, plan, disabled, onTick, onUntick, onMode }) {
	const convertRef = useRef(null);
	const undoRef = useRef(null);
	const pressed = useRef(false);
	// whether the form had an entry for the name when the choice started: undoing one the user added removes it
	const existed = useRef(true);
	const { kind } = choice;
	// the focus follows a click in this cell to the button that took its place
	const shown = `${converting}:${Boolean(entry)}`;
	useEffect(() => {
		if (!pressed.current || !shown) return;
		pressed.current = false;
		(undoRef.current ?? convertRef.current)?.focus();
	}, [shown]);

	const press = (action) => {
		pressed.current = true;
		action();
	};
	const covered = (
		<p className={`${NOTE} m-0`} data-dns-covered>
			<T id="host-dns.covered-by-wildcard" data={{ name: choice.wildcard }} />
		</p>
	);
	const convert = (to, label) => (
		<Button
			ref={convertRef}
			type="button"
			variant="outline"
			size="sm"
			disabled={disabled}
			data-dns-convert={to}
			onClick={() =>
				press(() => {
					existed.current = Boolean(entry);
					if (to === MODES.wildcard) onMode(name, to, existed.current);
					else onTick(name, to);
				})
			}
		>
			<T id={label} />
		</Button>
	);
	const undo = (action) => (
		<Button
			ref={undoRef}
			type="button"
			variant="link"
			size="sm"
			disabled={disabled}
			data-dns-undo
			onClick={() => press(action)}
		>
			<T id="host-dns.undo" />
		</Button>
	);

	if (kind === "kept-adopted") {
		return (
			<p className={`${NOTE} mt-1 mb-0`} data-dns-kept-adopted>
				<T id="host-dns.kept-adopted" data={{ wildcard: choice.wildcard }} />
			</p>
		);
	}
	if (kind === "no-adopt") {
		return (
			<p className={`${NOTE} m-0`} data-dns-existing>
				<T id="host-dns.exists-remove-first" data={choice.found ?? { type: "A", value: "" }} />
			</p>
		);
	}
	if (kind === "pick") {
		const own = Boolean(entry);
		return (
			<div className="flex flex-col gap-2">
				<RadioGroup
					className="gap-2"
					aria-label={intl.formatMessage({ id: "host-dns.choice-label" }, { name })}
					value={own ? "own" : "wildcard"}
					disabled={disabled}
					onValueChange={(value) => (value === "own" ? onTick(name, MODES.own) : onUntick(name))}
				>
					{[
						["wildcard", "host-dns.use-wildcard"],
						["own", "host-dns.own-record"],
					].map(([value, label]) => (
						<div key={value} className="flex items-center gap-2 text-sm">
							<RadioGroupItem id={`${id}-${value}`} value={value} />
							<label htmlFor={`${id}-${value}`}>
								<T id={label} />
							</label>
						</div>
					))}
				</RadioGroup>
				{own ? null : covered}
			</div>
		);
	}
	if (kind === "to-wildcard") {
		const text = converting === MODES.wildcard ? choiceText(choice, { mode: converting }, plan) : null;
		return (
			<div className="flex flex-col items-start gap-1">
				{text ? (
					<>
						<p className={`${NOTE} m-0`} data-dns-will-delete>
							<T id={text.id} data={text.values} />
						</p>
						{undo(() => onMode(name, undefined, existed.current))}
					</>
				) : (
					convert(MODES.wildcard, "host-dns.convert-wildcard")
				)}
			</div>
		);
	}
	// to-own and adopt
	const mode = kind === "adopt" ? MODES.adopt : MODES.own;
	return (
		<div className="flex flex-col items-start gap-1">
			{kind === "adopt" ? (
				<p className={`${NOTE} m-0`} data-dns-existing>
					<T id="host-dns.exists" data={choice.found ?? { type: "A", value: "" }} />
				</p>
			) : (
				covered
			)}
			{entry && converting === mode ? undo(() => onUntick(name)) : convert(mode, "host-dns.convert-own")}
		</div>
	);
}
