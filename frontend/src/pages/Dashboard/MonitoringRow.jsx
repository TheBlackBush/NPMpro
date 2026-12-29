import { FlagIcon, GaugeIcon, ShieldAlertIcon, ShieldBanIcon, TriangleAlertIcon } from "lucide-react";
import { Link } from "react-router";
import { Flag } from "src/components";
import { countryLabel } from "src/components/Monitoring/CountryName";
import { StatCard } from "src/components/Monitoring/StatCard";
import { useUser } from "src/hooks";
import { useMonitoringSummary } from "src/hooks/useMonitoring";
import { cn } from "src/lib/utils";
import { currentLocale, intl, T } from "src/locale";
import { banSegments, errorSegments, seriesStart, topCountryRows } from "src/modules/DashboardCards";
import { hiddenShortId } from "src/modules/HiddenTraffic";
import { errorRateTone, formatCount, sparklinePoints } from "src/modules/Monitoring";
import { cardStates, hasVisibleCard, SETTINGS_PATH } from "src/modules/MonitoringCards";
import { ADMIN, hasPermission, MANAGE, VIEW } from "src/modules/Permissions";
import { BanReasons, SplitBar } from "./BanReasons";
import { TopCountries } from "./TopCountries";

const percentFormat = new Intl.NumberFormat(currentLocale, { style: "percent", maximumFractionDigits: 1 });
const hourFormat = new Intl.DateTimeFormat(currentLocale, { hour: "numeric", minute: "2-digit" });

const WIDTH = 120;
const HEIGHT = 32;

/**
 * 24 hourly request counts as a small area chart in the primary colour.
 */
function Sparkline({ series }) {
	const values = series.map((s) => s.requests);
	const total = values.reduce((sum, n) => sum + (Number(n) || 0), 0);
	const { line, area } = sparklinePoints(values, WIDTH, HEIGHT);
	return (
		<svg
			className="block size-full text-primary"
			viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
			preserveAspectRatio="none"
			role="img"
			aria-label={intl.formatMessage({ id: "dashboard.monitoring.sparkline" }, { count: total })}
		>
			<polygon points={area} fill="currentColor" opacity="0.15" />
			<polyline
				points={line}
				fill="none"
				stroke="currentColor"
				strokeWidth="1.5"
				strokeLinejoin="round"
				strokeLinecap="round"
				vectorEffect="non-scaling-stroke"
			/>
		</svg>
	);
}

/**
 * Today's 4xx and 5xx answers as a split bar in the lower part of the card's picture, with a legend of two columns
 * under it: a colour dot, the class and its count.
 *
 * @param {object} props
 * @param {ReturnType<typeof errorSegments>} props.segments
 */
function ErrorSplit({ segments }) {
	return (
		<div className="flex h-full flex-col justify-end gap-1.5">
			<SplitBar segments={segments} />
			<ul className="m-0 grid list-none grid-cols-2 gap-x-3 p-0 text-xs text-muted-foreground">
				{segments.map((segment) => (
					<li key={segment.key} className="flex min-w-0 items-center gap-1.5">
						<span className={cn("size-2 shrink-0 rounded-full", segment.tone.dot)} aria-hidden="true" />
						<span className="flex-1">{segment.label}</span>
						<strong className="shrink-0 font-semibold text-foreground tabular-nums">
							{formatCount(segment.count)}
						</strong>
					</li>
				))}
			</ul>
		</div>
	);
}

/**
 * The requests graph with a time axis under it (the first hour of the series on the left, "now" on the right). The
 * axis has the height of the error card's legend, so the graph ends on the line of the error card's bar.
 *
 * @param {object} props
 * @param {Array<{bucket: number, requests: number}>} props.series  series24h of the summary, two points or more
 */
function RequestsGraph({ series }) {
	const start = seriesStart(series);
	return (
		<div className="flex h-full flex-col gap-1.5">
			<div className="min-h-0 flex-1">
				<Sparkline series={series} />
			</div>
			<div className="flex justify-between text-xs text-muted-foreground tabular-nums">
				<span>{start === null ? null : hourFormat.format(start)}</span>
				<T id="dashboard.monitoring.now" />
			</div>
		</div>
	);
}

/**
 * The picture under a card's hint: the same height in every card, so the numbers, hints and pictures of the row line
 * up.
 */
function CardPicture({ children }) {
	return <div className="mt-2 h-18 min-w-0">{children}</div>;
}

/**
 * The body of a card whose feature is off or has no number yet, as high as the numbers and picture of a full card. An
 * off card says so and, for a user who may change settings, links to the section that turns the feature on.
 *
 * @param {object} props
 * @param {"off"|"empty"} props.state
 * @param {string} props.offId       translation key of the "is off" line
 * @param {string} props.to          the settings section of the feature
 * @param {boolean} props.canChange  the user may change settings
 */
function CardPlaceholder({ state, offId, to, canChange }) {
	return (
		<div className="flex min-h-35 flex-col justify-center gap-1 text-sm text-muted-foreground">
			{state === "off" ? (
				<>
					<span>
						<T id={offId} />
					</span>
					{canChange ? (
						<Link
							to={to}
							className="w-fit rounded-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
						>
							<T id="dashboard.monitoring.turn-on" />
						</Link>
					) : null}
				</>
			) : (
				<T id="dashboard.monitoring.no-data" />
			)}
		</div>
	);
}

/**
 * The hint of the requests card: the visitors, or the graph's span while they are not counted. With local traffic
 * hidden it says so first, since a narrow card cuts the end of the line.
 */
function RequestsHint({ visitors, hidden }) {
	const hiddenId = hiddenShortId(hidden);
	return (
		<>
			{hiddenId ? (
				<>
					<T id={hiddenId} />
					<span className="mx-1">·</span>
				</>
			) : null}
			{typeof visitors === "number" ? (
				<T id="monitoring.visitors" data={{ count: visitors }} />
			) : (
				<T id="dashboard.monitoring.last-24h" />
			)}
		</>
	);
}

/**
 * Row of four monitoring cards above the dashboard tiles. A card whose feature is off or has no number yet shows a
 * placeholder in its place (modules/MonitoringCards.js decides). Only rendered for administrators (the summary
 * endpoint is admin only).
 */
function MonitoringRow() {
	const { data } = useMonitoringSummary();
	const { data: user } = useUser("me");
	if (!data) return null;
	const canView = hasPermission(ADMIN, VIEW, user?.permissions, user?.roles);
	const canChange = hasPermission(ADMIN, MANAGE, user?.permissions, user?.roles);
	const states = cardStates(data, { canView });
	const keyRefused = canView && data.crowdsecKeyRefused === true;
	if (!hasVisibleCard(states) && !keyRefused) return null;

	const {
		requestsToday,
		series24h,
		errorRateToday,
		clientErrorsToday,
		serverErrorsToday,
		activeBans,
		bansAdded24h,
		topBanReasons,
		topCountriesToday,
		visitorsToday,
	} = data;
	const countries = topCountryRows(topCountriesToday);
	const reasons = banSegments(activeBans, topBanReasons);
	const placeholder = (key, icon, labelId, offId) =>
		states[key] === "hidden" ? null : (
			<StatCard key={key} icon={icon} label={<T id={labelId} />}>
				<CardPlaceholder state={states[key]} offId={offId} to={SETTINGS_PATH[key]} canChange={canChange} />
			</StatCard>
		);
	const cards = [
		states.requests !== "data" ? (
			placeholder("requests", GaugeIcon, "dashboard.monitoring.requests", "dashboard.monitoring.traffic-off")
		) : (
			<StatCard
				key="requests"
				to="/monitoring/traffic"
				icon={GaugeIcon}
				tone="info"
				label={<T id="dashboard.monitoring.requests" />}
				value={formatCount(requestsToday)}
				// the hint line is always there (the visitors, or the graph's span while they are off), so the graph
				// lines up with the pictures of the other cards
				hint={<RequestsHint visitors={visitorsToday} hidden={data.hidden} />}
			>
				<CardPicture>{series24h?.length > 1 ? <RequestsGraph series={series24h} /> : null}</CardPicture>
			</StatCard>
		),
		states.errors !== "data" ? (
			placeholder(
				"errors",
				TriangleAlertIcon,
				"dashboard.monitoring.error-rate",
				"dashboard.monitoring.traffic-off",
			)
		) : (
			<StatCard
				key="errors"
				to="/monitoring/traffic"
				icon={TriangleAlertIcon}
				tone={errorRateTone(errorRateToday)}
				label={<T id="dashboard.monitoring.error-rate" />}
				value={percentFormat.format(errorRateToday)}
				hint={<T id="monitoring.stat.error-rate.hint" />}
			>
				<CardPicture>
					<ErrorSplit segments={errorSegments(clientErrorsToday, serverErrorsToday)} />
				</CardPicture>
			</StatCard>
		),
		states.bans !== "data" ? (
			placeholder("bans", ShieldBanIcon, "monitoring.crowdsec.active-bans", "dashboard.monitoring.crowdsec-off")
		) : (
			<StatCard
				key="bans"
				to="/monitoring/crowdsec"
				icon={ShieldBanIcon}
				tone="destructive"
				label={<T id="monitoring.crowdsec.active-bans" />}
				value={formatCount(activeBans)}
				hint={
					<span className={bansAdded24h > 0 ? "font-medium text-destructive" : undefined}>
						<T id="dashboard.monitoring.bans-added" data={{ count: formatCount(bansAdded24h ?? 0) }} />
					</span>
				}
			>
				<CardPicture>{reasons.length > 0 ? <BanReasons segments={reasons} /> : null}</CardPicture>
			</StatCard>
		),
		states.countries !== "data" ? (
			placeholder("countries", FlagIcon, "dashboard.monitoring.top-countries", "dashboard.monitoring.traffic-off")
		) : (
			<StatCard
				key="country"
				to="/monitoring/traffic"
				icon={FlagIcon}
				tone="primary"
				label={<T id="dashboard.monitoring.top-countries" />}
				value={
					<>
						<Flag countryCode={countries[0].code} className="me-2 align-[-0.1em]" tooltip={false} />
						{countryLabel(countries[0].code)}
					</>
				}
				hint={<T id="monitoring.requests" data={{ count: countries[0].requests }} />}
			>
				<CardPicture>{countries.length > 1 ? <TopCountries rows={countries.slice(1)} /> : null}</CardPicture>
			</StatCard>
		),
	];

	return (
		<>
			{keyRefused ? (
				<Link
					to="/settings/crowdsec"
					className="flex items-center gap-2 rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm font-medium text-foreground outline-none hover:bg-destructive/15 focus-visible:ring-[3px] focus-visible:ring-ring/50"
				>
					<ShieldAlertIcon className="size-4 shrink-0 text-destructive" aria-hidden="true" />
					<T id="dashboard.crowdsec-key-refused" />
				</Link>
			) : null}
			{hasVisibleCard(states) ? <div className="grid gap-4 @lg:grid-cols-2 @4xl:grid-cols-4">{cards}</div> : null}
		</>
	);
}

export { MonitoringRow };
