import { cn } from "src/lib/utils";
import { T } from "src/locale";

// whole links at least 24 px tall (WCAG 2.5.8) without changing the text size
const LINK = "inline-flex min-h-6 items-center underline-offset-4 hover:text-foreground hover:underline";
// the names are proper names: only the joining word is translated
const PROJECT = { href: "https://github.com/TheBlackBush", project: "NPMpro", author: "TheBlackBush" };
// the GeoIP databases' licences ask for these notices; both are always shown
const NOTICES = [
	{ href: "https://db-ip.com", text: "IP Geolocation by DB-IP (CC BY 4.0)" },
	{ href: "https://www.maxmind.com", text: "GeoLite Data by MaxMind" },
];

/**
 * The credits of the app footer and the signed-out pages (no data fetch: it shows before sign-in too). In a narrow
 * container the project is on a line of its own above the notices; the caller provides the `@container`.
 */
export function Credits({ className }) {
	return (
		<div className={cn("flex flex-col items-center gap-x-4 text-muted-foreground text-xs @xl:flex-row", className)}>
			<a href={PROJECT.href} target="_blank" rel="noopener noreferrer" className={LINK}>
				<T id="footer.credit" data={{ project: PROJECT.project, author: PROJECT.author }} />
			</a>
			<div className="flex flex-wrap items-center justify-center gap-x-3 @xl:gap-x-4">
				{NOTICES.map(({ href, text }) => (
					<a key={href} href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
						{text}
					</a>
				))}
			</div>
		</div>
	);
}
