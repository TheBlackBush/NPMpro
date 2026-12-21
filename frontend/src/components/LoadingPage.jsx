import { Loading } from "src/components";
import { cn } from "src/lib/utils";

const FULL_SCREEN_DELAY = 400;

/**
 * A centred loading indicator for a whole page.
 *
 * @param {Object}  props
 * @param {boolean} [props.fullScreen]  the full viewport height (the app start before the shell exists); without it
 *   the indicator fills a page area under the top bar
 * @param {number}  [props.delay]  render only the background for this many milliseconds; a whole-screen load waits
 *   FULL_SCREEN_DELAY by default, so a fast first answer (the login, or the starting page after a restart) does not
 *   flash the logo
 */
export function LoadingPage({ label, noLogo, delay, fullScreen = false }) {
	const wait = delay ?? (fullScreen ? FULL_SCREEN_DELAY : 0);
	return (
		<div
			className={cn(
				"flex items-center justify-center p-4",
				fullScreen ? "min-h-svh bg-muted/40" : "min-h-[50vh]",
			)}
		>
			<div className="w-full max-w-sm">
				<Loading label={label} noLogo={noLogo} delay={wait} />
			</div>
		</div>
	);
}
