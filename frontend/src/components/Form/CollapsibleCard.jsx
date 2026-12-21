import { ChevronRight, Info } from "lucide-react";
import { useRef } from "react";
import { TapTooltip } from "src/components/TapTooltip";
import { cn } from "src/lib/utils";
import { settingsCardClass } from "src/modules/SettingLayout";

// a click that closes a part holding the focus moves the focus to the part's trigger (WebKit does not focus a clicked
// button, so the focus would fall to the page)
const toggler = (open, onOpenChange, panel, trigger) => () => {
	if (open && panel.current?.contains(document.activeElement)) trigger.current?.focus();
	onOpenChange(!open);
};

const chevronClass = (open) => cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90");

// a titled card is a group named by its title (as SettingsCard)
const groupOf = (titleId) => ({ role: "group", "aria-labelledby": titleId });

/**
 * A collapsible card of form lines in the Settings card design: a title line (the chevron and the title as the
 * trigger, the info icon, a summary, and actions such as a switch on the right), then the body. The body stays
 * mounted while closed (hidden), so its fields keep their values, registration and focus. The open state is the
 * caller's (useOpenOnRefusedSave). The trigger is no form control: it stays outside a View window's disabled
 * fieldset, which goes inside the body and around the actions.
 *
 * @param {Object}          props
 * @param {string}          props.id            base of the ids (-title, -trigger, -summary, -panel)
 * @param {React.ReactNode} props.title
 * @param {React.ReactNode} [props.info]        the info icon's tooltip
 * @param {React.ReactNode} [props.summary]     badges after the title, also the trigger's description
 * @param {React.ReactNode} [props.actions]     right aligned in the title line, above the stretched trigger
 * @param {boolean}         props.open
 * @param {Function}        props.onOpenChange  (open) => void
 * @param {string}          [props.className]
 * @param {React.ReactNode} props.children      SettingLine lines
 */
export function CollapsibleCard({ id, title, info, summary, actions, open, onOpenChange, className, children }) {
	const panel = useRef(null);
	const trigger = useRef(null);
	const card = settingsCardClass({ lines: true, open, collapsible: true });
	const titleId = `${id}-title`;
	const summaryId = `${id}-summary`;
	return (
		<div {...groupOf(titleId)} className={cn(card.card, className)}>
			<div className={card.header}>
				<div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
					<h3 id={titleId} className="min-w-0 text-base font-medium">
						<button
							ref={trigger}
							type="button"
							id={`${id}-trigger`}
							aria-expanded={open}
							aria-controls={`${id}-panel`}
							aria-describedby={summary ? summaryId : undefined}
							onClick={toggler(open, onOpenChange, panel, trigger)}
							className={cn(card.trigger, "flex items-center gap-1.5")}
						>
							<ChevronRight aria-hidden="true" className={chevronClass(open)} />
							{title}
						</button>
					</h3>
					{info ? (
						// above the stretched trigger, so the icon keeps its own hover, focus and clicks
						<TapTooltip content={info}>
							<button
								type="button"
								data-card-info=""
								aria-labelledby={titleId}
								className="relative z-10 inline-flex shrink-0 cursor-help items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
							>
								<Info aria-hidden="true" className="size-3.5" />
							</button>
						</TapTooltip>
					) : null}
					{summary ? (
						<span id={summaryId} className="flex min-w-0 flex-wrap items-center gap-1">
							{summary}
						</span>
					) : null}
				</div>
				{actions ? (
					// above the stretched trigger, so the switch keeps its own clicks
					<div className="relative z-10 ml-auto flex shrink-0 items-center gap-2">{actions}</div>
				) : null}
			</div>
			<section
				ref={panel}
				id={`${id}-panel`}
				aria-labelledby={`${id}-trigger`}
				hidden={!open}
				className={card.body}
			>
				{children}
			</section>
		</div>
	);
}

/**
 * A "More options" line inside a card body: a trigger line (chevron, label, a muted summary of what is inside) and the
 * lines under it, hidden but mounted while closed. The same rules as CollapsibleCard: the state is the caller's, the
 * trigger stays outside a View window's disabled fieldset.
 *
 * @param {Object}          props
 * @param {string}          props.id            base of the ids (-trigger, -panel)
 * @param {React.ReactNode} props.label
 * @param {React.ReactNode} [props.summary]
 * @param {boolean}         props.open
 * @param {Function}        props.onOpenChange  (open) => void
 * @param {React.ReactNode} props.children      SettingLine lines
 */
export function MoreOptions({ id, label, summary, open, onOpenChange, children }) {
	const panel = useRef(null);
	const trigger = useRef(null);
	return (
		<div>
			<button
				ref={trigger}
				type="button"
				id={`${id}-trigger`}
				data-more-options=""
				aria-expanded={open}
				aria-controls={`${id}-panel`}
				onClick={toggler(open, onOpenChange, panel, trigger)}
				className="flex w-full min-w-0 items-center gap-2 px-4 py-3 text-left text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
			>
				<ChevronRight aria-hidden="true" className={chevronClass(open)} />
				<span className="shrink-0 font-medium">{label}</span>
				{summary ? <span className="min-w-0 truncate text-muted-foreground">{summary}</span> : null}
			</button>
			<div ref={panel} id={`${id}-panel`} hidden={!open} className="border-t">
				{children}
			</div>
		</div>
	);
}
