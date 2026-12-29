import { ActivityIcon, ChartColumnIcon, ExternalLinkIcon, ScrollTextIcon, ShieldIcon } from "lucide-react";
import { Navigate, NavLink, useParams } from "react-router";
import { ErrorNotFound, HasPermission } from "src/components";
import { EmptyState } from "src/components/Monitoring";
import { Button } from "src/components/ui/button";
import { Card, CardContent } from "src/components/ui/card";
import { useUser } from "src/hooks";
import { cn } from "src/lib/utils";
import { intl, T } from "src/locale";
import { monitoringLanding } from "src/modules/Navigation";
import { ADMIN, VIEW } from "src/modules/Permissions";
import { sectionAccent } from "src/modules/SectionAccents";
import { UNDERLINE } from "src/modules/Underline";
import Crowdsec from "./Crowdsec";
import LiveLog from "./LiveLog";
import Traffic from "./Traffic";

// one entry per tab, in the URL as /monitoring/<id>; `flag` is the user field that turns the tab on
const TABS = [
	{ id: "traffic", labelKey: "monitoring.tab.traffic", icon: ChartColumnIcon, element: Traffic, flag: "monitoring" },
	{ id: "crowdsec", labelKey: "monitoring.tab.crowdsec", icon: ShieldIcon, element: Crowdsec, flag: "monitoring" },
	{
		id: "live",
		labelKey: "monitoring.tab.live",
		icon: ScrollTextIcon,
		element: LiveLog,
		flag: "liveLog",
	},
];

const GOACCESS = "/goaccess";

// the typed tab has nothing to show (traffic statistics off and no CrowdSec bouncer): nothing is fetched. A user with
// GoAccess on still gets the way to it.
function MonitoringOff({ goaccess }) {
	return (
		<Card>
			<CardContent>
				<EmptyState
					icon={ActivityIcon}
					title={<T id="monitoring.off" />}
					subtitle={<T id="monitoring.off.subtitle" />}
					to="/settings/monitoring"
					action={<T id="monitoring.traffic.enable" />}
				>
					{goaccess ? (
						<Button asChild>
							<a href={GOACCESS} target="_blank" rel="noopener noreferrer">
								<T id="settings.logs.goaccess.open" />
								<ExternalLinkIcon data-icon="inline-end" aria-hidden="true" />
							</a>
						</Button>
					) : null}
				</EmptyState>
			</CardContent>
		</Card>
	);
}

// the tabs (links, as the Certificates tabs) and the GoAccess link share one look; the open tab is the NavLink with
// aria-current="page", marked by the underline
const TAB = cn(
	"relative inline-flex h-9 items-center gap-2 px-3 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none aria-[current=page]:text-foreground [&_svg]:size-4 [&_svg]:shrink-0",
	UNDERLINE,
	"after:inset-x-3 after:bottom-0",
	sectionAccent("monitoring").underline,
);

const Monitoring = () => {
	const { tab } = useParams();
	const { data: user } = useUser("me");
	const tabs = TABS.filter((t) => user?.[t.flag]);
	const current = TABS.find((t) => t.id === tab);
	const Tab = current?.element;

	// /monitoring has no tab: once the user is loaded, go to the first page that is on
	if (!tab && user && (user.monitoring || user.liveLog)) return <Navigate to={monitoringLanding(user)} replace />;

	// HasPermission shows the loading state until the user is loaded, so no tab mounts (and fetches) before the
	// monitoring flag is known
	return (
		<HasPermission section={ADMIN} permission={VIEW} pageLoading loadingNoLogo>
			<section className="flex flex-col gap-4">
				<div className="flex min-w-0 items-center gap-2">
					{/* the menu's Monitoring icon in the page's accent */}
					<ChartColumnIcon className="size-6 shrink-0 text-section-monitoring" aria-hidden="true" />
					<h1 className="text-2xl font-semibold tracking-tight">
						<T id="monitoring" />
					</h1>
				</div>
				{tabs.length > 0 ? (
					<>
						<nav
							className="flex flex-wrap items-center border-b"
							aria-label={intl.formatMessage({ id: "monitoring" })}
						>
							{/* the URL is the source: each tab is a link and NavLink marks the open one with
							    aria-current */}
							{tabs.map(({ id, labelKey, icon: Icon }) => (
								<NavLink key={id} to={`/monitoring/${id}`} className={TAB}>
									<Icon aria-hidden="true" />
									<T id={labelKey} />
								</NavLink>
							))}
							{user.goaccess ? (
								<a href={GOACCESS} target="_blank" rel="noopener noreferrer" className={TAB}>
									<T id="goaccess" />
									<ExternalLinkIcon aria-hidden="true" />
								</a>
							) : null}
						</nav>
						{!current ? <ErrorNotFound level={2} /> : user[current.flag] ? <Tab /> : <MonitoringOff />}
					</>
				) : (
					<MonitoringOff goaccess={user?.goaccess} />
				)}
			</section>
		</HasPermission>
	);
};

export default Monitoring;
