import { Fragment, useLayoutEffect, useMemo, useRef } from "react";
import { NavLink, useNavigate, useParams } from "react-router";
import { ErrorNotFound } from "src/components";
import { AppSelect } from "src/components/AppSelect";
import { usePreferences } from "src/context/PreferencesContext";
import { confirmLeave } from "src/hooks";
import { cn } from "src/lib/utils";
import { intl, T } from "src/locale";
import { groupSections } from "src/modules/SettingsSections";
import { SettingsSectionContext } from "./SettingsHeading";
import { SECTIONS } from "./sections";

// the menu's categories, each with its sections (fixed, so grouped once)
const CATEGORIES = groupSections(SECTIONS);

const LINK =
	"flex items-center gap-2 rounded-md px-3 py-2 text-sm outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50";
const LINK_ACTIVE = "bg-muted font-medium text-foreground";

// The sticky app header: the top bar layout is the h-14 bar plus the menu row from lg on (106 px), the sidebar layout
// only the h-14 bar (shell/TopBar.jsx, shell/AppShell.jsx). The section nav and the scroll margin keep 1rem below it
// (whole class strings for Tailwind).
const BELOW_HEADER = {
	topbar: {
		nav: "lg:top-[7.625rem] lg:max-h-[calc(100dvh-8.625rem)]",
		content: "scroll-mt-14 lg:scroll-mt-[7.625rem]",
	},
	sidebar: { nav: "lg:top-18 lg:max-h-[calc(100dvh-5.5rem)]", content: "scroll-mt-18" },
};

// the bottom edge of the sticky app header in the viewport, measured, so a layout change cannot hide a heading under it
const headerBottom = () => document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;

export default function Layout() {
	const { section } = useParams();
	const navigate = useNavigate();
	const content = useRef(null);
	const { navLayout } = usePreferences();
	const below = BELOW_HEADER[navLayout] ?? BELOW_HEADER.topbar;
	const seen = useRef(section);
	const current = SECTIONS.find((s) => s.id === section);
	// the phone picker's groups, one per category (the labels follow the language)
	const groups = useMemo(
		() =>
			CATEGORIES.map((category) => ({
				key: category.id,
				label: intl.formatMessage({ id: category.labelKey }),
				options: category.sections.map(({ id, labelKey }) => ({
					value: id,
					label: intl.formatMessage({ id: labelKey }),
				})),
			})),
		[],
	);

	// A section change swaps content of another height: when the user had scrolled down, the new section's heading is
	// above the viewport (the browser clamps the scroll position). Bring it back below the sticky header before paint.
	useLayoutEffect(() => {
		if (seen.current === section) return;
		seen.current = section;
		const top = content.current?.getBoundingClientRect().top;
		if (top !== undefined && top < headerBottom()) {
			content.current.scrollIntoView({ block: "start", behavior: "instant" });
		}
	}, [section]);

	if (!current) {
		return <ErrorNotFound level={2} />;
	}

	const Section = current.element;

	return (
		<div className="grid gap-6 lg:grid-cols-[14rem_1fr]">
			<div className="lg:hidden">
				<label className="sr-only" htmlFor="settings-section">
					<T id="settings.section" />
				</label>
				{/* controlled by the route: a refused leave leaves the value on the current section */}
				<AppSelect
					id="settings-section"
					value={current.id}
					options={groups}
					onValueChange={async (id) => {
						if (await confirmLeave()) void navigate(`/settings/${id}`);
					}}
				/>
			</div>
			<nav
				aria-label={intl.formatMessage({ id: "settings" })}
				className={cn("hidden lg:sticky lg:block lg:self-start lg:overflow-y-auto", below.nav)}
			>
				{CATEGORIES.map((category, index) => (
					<Fragment key={category.id}>
						<h2
							className={cn(
								"px-3 pb-1 text-xs font-medium text-muted-foreground uppercase",
								index > 0 && "mt-4",
							)}
						>
							<T id={category.labelKey} />
						</h2>
						<ul className="flex flex-col gap-0.5">
							{category.sections.map(({ id, labelKey, icon: Icon }) => (
								<li key={id}>
									<NavLink
										to={`/settings/${id}`}
										className={({ isActive }) => cn(LINK, isActive && LINK_ACTIVE)}
									>
										<Icon className="size-4 shrink-0" aria-hidden="true" />
										<T id={labelKey} />
									</NavLink>
								</li>
							))}
						</ul>
					</Fragment>
				))}
			</nav>
			<div
				ref={content}
				data-settings-content
				className={cn("flex min-h-[70vh] min-w-0 flex-col", below.content)}
			>
				<SettingsSectionContext.Provider value={current.id}>
					<Section />
				</SettingsSectionContext.Provider>
			</div>
		</div>
	);
}
