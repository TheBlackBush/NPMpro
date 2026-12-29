import { ExternalLink, Search } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { TapTooltip } from "src/components/TapTooltip";
import { Button } from "src/components/ui/button";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "src/components/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "src/components/ui/dialog";
import { Kbd } from "src/components/ui/kbd";
import { confirmLeave, useUser } from "src/hooks";
import { intl } from "src/locale";
import { importOptional } from "src/modules/ChunkReload";
import { isPaletteShortcut, matchingGroups, paletteGroups, windowIsOpen } from "src/modules/CommandPalette";
import { focusOptions } from "src/modules/FocusReturn";
import { SECTIONS } from "src/pages/Settings/sections";

const PaletteContext = createContext({ open: false, setOpen: () => {}, openerRef: { current: null } });

/** Holds whether the palette is open, so the buttons in the top bar and the sidebar header can open it */
export function CommandPaletteProvider({ children }) {
	const [open, setOpen] = useState(false);
	// what had the focus when the palette opened (the button, or after the shortcut whatever was focused): the palette
	// gives the focus back to it when it closes
	const openerRef = useRef(null);
	const value = useMemo(() => ({ open, setOpen, openerRef }), [open]);
	return <PaletteContext.Provider value={value}>{children}</PaletteContext.Provider>;
}

// "⌘ K" on a Mac, "Ctrl K" elsewhere
const shortcutHint = () => (navigator.userAgent.includes("Mac") ? "⌘ K" : "Ctrl K");

/** Opens the palette; below the sm breakpoint only the icon shows */
export function CommandPaletteButton() {
	const { setOpen, openerRef } = useContext(PaletteContext);
	const label = intl.formatMessage({ id: "palette.button" });
	return (
		<TapTooltip content={label} tap={false}>
			<Button
				type="button"
				variant="outline"
				size="icon"
				className="gap-2 sm:w-auto sm:px-2.5"
				aria-label={label}
				aria-keyshortcuts="Control+K Meta+K"
				onClick={(event) => {
					// the button itself: Safari does not focus a clicked button
					openerRef.current = event.currentTarget;
					setOpen(true);
				}}
			>
				<Search aria-hidden="true" />
				<span className="hidden text-muted-foreground sm:inline">{label}</span>
				<Kbd className="hidden sm:inline-flex">{shortcutHint()}</Kbd>
			</Button>
		</TapTooltip>
	);
}

const labelOf = (item) => intl.formatMessage({ id: item.labelKey });

// The results part is a chunk of its own, loaded with the first opening. Not React's lazy: while it loads, and when it
// cannot be loaded, the pages and Settings sections stay usable.
function useResultsPart() {
	const [part, setPart] = useState({ Results: null, failed: false });
	useEffect(() => {
		let current = true;
		importOptional(() => import("./PaletteResults")).then(
			(module) => current && setPart({ Results: module.default, failed: false }),
			() => current && setPart({ Results: null, failed: true }),
		);
		return () => {
			current = false;
		};
	}, []);
	return part;
}

// What the open palette shows. It mounts with each opening, so every search starts empty. A reopening during the
// closing animation does not mount it again: the text typed stays.
function PaletteBody({ onOpenPage, onOpenWindow, onGoTo }) {
	const { data: user } = useUser("me");
	const [query, setQuery] = useState("");
	const groups = matchingGroups(paletteGroups(user, SECTIONS), query, labelOf);
	const { Results, failed } = useResultsPart();
	const typed = query.trim() !== "";
	const loadFailed = intl.formatMessage({ id: "palette.load-failed" });
	const pages = groups.map((group) => (
		<CommandGroup key={group.id} heading={intl.formatMessage({ id: `palette.${group.id}` })}>
			{group.items.map((item) => (
				// the id keeps equal labels in different groups apart
				<CommandItem key={item.id} value={`${group.id}:${item.id}`} onSelect={() => onOpenPage(item)}>
					{labelOf(item)}
					{item.external && <ExternalLink className="ml-auto" aria-hidden="true" />}
				</CommandItem>
			))}
		</CommandGroup>
	));

	return (
		// shouldFilter off: cmdk would score the rows itself and sort the groups by score
		<Command shouldFilter={false} label={intl.formatMessage({ id: "palette.button" })}>
			<CommandInput
				value={query}
				onValueChange={setQuery}
				placeholder={intl.formatMessage({ id: "palette.placeholder" })}
			/>
			{Results ? (
				<Results
					query={query}
					pageCount={groups.reduce((sum, group) => sum + group.items.length, 0)}
					onOpenWindow={onOpenWindow}
					onGoTo={onGoTo}
				>
					{pages}
				</Results>
			) : (
				<>
					{/* in the page before the chunk fails, so a screen reader hears the line */}
					<p role="status" className="sr-only">
						{typed && failed ? loadFailed : ""}
					</p>
					<CommandList label={intl.formatMessage({ id: "palette.title" })}>
						{pages}
						{typed ? (
							<div className="px-3 py-2 text-muted-foreground text-sm">
								{failed ? loadFailed : intl.formatMessage({ id: "loading" })}
							</div>
						) : null}
					</CommandList>
				</>
			)}
		</Command>
	);
}

/**
 * The Ctrl+K / Cmd+K palette: pages, (admins) Settings sections and, once something is typed, the hosts, streams,
 * certificates and access lists. Mount once inside the provider.
 */
export function CommandPalette() {
	const { open, setOpen, openerRef } = useContext(PaletteContext);
	const navigate = useNavigate();
	// what the picked row does, run once the palette is gone and the focus is back on the opener: a window or a question
	// that opens then takes that element as the one to give the focus back to
	const afterCloseRef = useRef(null);
	// the palette's own content: while it closes, its input can still have the focus
	const contentRef = useRef(null);

	useEffect(() => {
		const onKeyDown = (event) => {
			if (event.repeat || !isPaletteShortcut(event)) return;
			event.preventDefault();
			if (!open) {
				if (windowIsOpen(document)) return;
				// a quick reopen while the palette is still closing: the focus is in its input, so the earlier opener stays
				const active = document.activeElement;
				if (!contentRef.current?.contains(active)) openerRef.current = active;
			}
			setOpen((o) => !o);
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [open, setOpen, openerRef]);

	// opened again before it was gone: the earlier pick is dropped
	useEffect(() => {
		if (open) afterCloseRef.current = null;
	}, [open]);

	const closeThen = (action) => {
		afterCloseRef.current = action;
		setOpen(false);
	};

	// like the links: a page with unsaved changes asks first
	const goTo = async (to) => {
		if (await confirmLeave()) void navigate(to);
	};

	const openPage = ({ to, external }) => {
		if (!external) {
			closeThen(() => void goTo(to));
			return;
		}
		// at once: a browser opens a new tab only right after the key or the click
		setOpen(false);
		window.open(to, "_blank", "noopener");
	};

	return (
		// Composed here instead of CommandDialog, which renders its title and description outside the dialog content
		// (they would sit in the page while the palette is closed); the classes are CommandDialog's,
		// wider for a host with its address, and at the top of a phone, above its keyboard
		<Dialog open={open} onOpenChange={setOpen}>
			<DialogContent
				ref={contentRef}
				className="top-4 translate-y-0 overflow-hidden rounded-xl! p-0 sm:top-1/4 sm:max-w-lg"
				showCloseButton={false}
				onCloseAutoFocus={(event) => {
					// Radix has no trigger to return to here
					const opener = openerRef.current;
					openerRef.current = null;
					if (opener?.isConnected && opener !== document.body) {
						event.preventDefault();
						opener.focus(focusOptions(opener));
					}
					const action = afterCloseRef.current;
					afterCloseRef.current = null;
					action?.();
				}}
			>
				<DialogTitle className="sr-only">{intl.formatMessage({ id: "palette.title" })}</DialogTitle>
				<DialogDescription className="sr-only">
					{intl.formatMessage({ id: "palette.description" })}
				</DialogDescription>
				<PaletteBody
					onOpenPage={openPage}
					onOpenWindow={closeThen}
					onGoTo={(to) => closeThen(() => void goTo(to))}
				/>
			</DialogContent>
		</Dialog>
	);
}
