import { ExternalLink } from "lucide-react";
import { NavLink, useLocation } from "react-router";
import { cn } from "src/lib/utils";
import { intl } from "src/locale";
import { navAccent } from "src/modules/SectionAccents";
import { useNavItems } from "./useNavItems";

const ROW =
	"relative inline-flex h-9 whitespace-nowrap items-center gap-2 rounded-md px-2 xl:px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground";
// the underline grows from the left under the pointer or the keyboard focus and stays under the open page
const UNDERLINE =
	"after:absolute after:inset-x-2 xl:after:inset-x-3 after:-bottom-1.5 after:h-0.5 after:origin-left after:rounded-full after:transition-transform after:duration-200 after:ease-out motion-reduce:after:transition-none";
const UNDERLINE_IDLE = "after:scale-x-0 hover:after:scale-x-100 focus-visible:after:scale-x-100";
const ROW_ACTIVE = "text-foreground";
const COLUMN = "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium hover:bg-muted";
const COLUMN_ACTIVE = "text-foreground";

/** Whether a nav item is the current page: "/" matches exactly, the others by prefix; external items never */
export function isActivePath(pathname, { to, external }) {
	return !external && (to === "/" ? pathname === "/" : pathname.startsWith(to));
}

/**
 * The main links as a nav landmark.
 *
 * @param {Object}   props
 * @param {"row"|"column"} [props.orientation]  row (icons and labels) for the top bar, column for the phone menu
 * @param {Function} [props.onNavigate]         called when a link is followed (closes the phone menu)
 */
export function NavLinks({ orientation = "row", onNavigate }) {
	const items = useNavItems();
	const { pathname } = useLocation();
	const column = orientation === "column";

	return (
		<nav aria-label={intl.formatMessage({ id: "aria.main-navigation" })}>
			<ul className={cn("flex gap-1", column ? "flex-col" : "w-full flex-row items-center")}>
				{items.map((item) => {
					const { id, to, label, Icon, external } = item;
					const active = isActivePath(pathname, item);
					const accent = navAccent(id);
					const className = cn(
						column ? COLUMN : ROW,
						active && (column ? COLUMN_ACTIVE : ROW_ACTIVE),
						// the underline of the top bar in the page's accent (the brand gradient without one)
						!column && cn(UNDERLINE, accent.underline, !active && UNDERLINE_IDLE),
						// the phone menu row: tinted in the page's accent, the icon in the accent colour
						active && column && cn(accent.bg, "hover:bg-muted"),
					);
					return (
						// the row ends with Settings on the right
						<li key={id} className={cn(!column && id === "settings" && "ms-auto")}>
							{external ? (
								<a href={to} target="_blank" rel="noopener" className={className} onClick={onNavigate}>
									<Icon className={cn("size-4", !column && "hidden xl:block")} aria-hidden="true" />
									{label}
									<ExternalLink className="size-3.5" aria-hidden="true" />
								</a>
							) : (
								<NavLink
									to={to}
									end={to === "/"}
									className={className}
									aria-current={active ? "page" : undefined}
									onClick={onNavigate}
								>
									<Icon
										className={cn(
											"size-4",
											!column && "hidden xl:block",
											active && column && accent.text,
										)}
										aria-hidden="true"
									/>
									{label}
								</NavLink>
							)}
						</li>
					);
				})}
			</ul>
		</nav>
	);
}
