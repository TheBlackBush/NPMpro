import { BrandMark } from "src/components/BrandMark";
import { cn } from "src/lib/utils";
import { Credits } from "./Credits";
import { LanguageMenu } from "./LanguageMenu";
import { MaintenanceBanner } from "./MaintenanceBanner";
import { ThemeMenu } from "./ThemeMenu";

const WIDTHS = { sm: "max-w-sm", md: "max-w-md", lg: "max-w-2xl" };

/**
 * The frame of the pages shown without a session (Login, Setup, Unhealthy): the logo, the language and theme menus
 * right-aligned between the logo and the card, the maintenance banner, the page's card and the credits. Needs no
 * router or session.
 *
 * @param {Object} props
 * @param {"sm"|"md"|"lg"} [props.width]  the column width: sm for sign-in, md for the longer setup form, lg for
 *        the takeover after it
 * @param {boolean} [props.languages]  false hides the language menu: a choice reloads the page
 */
export function AuthLayout({ width = "sm", languages = true, children }) {
	return (
		<div className="flex min-h-svh flex-col bg-muted/40">
			<main className="flex flex-1 flex-col items-center justify-center px-4 pt-6 pb-6">
				<div className={cn("flex w-full flex-col gap-6", WIDTHS[width] ?? WIDTHS.sm)}>
					<BrandMark variant="stacked" size={120} alt="NPMpro" className="mx-auto" />
					<div className="-my-4 flex justify-end gap-1">
						{languages ? <LanguageMenu /> : null}
						<ThemeMenu />
					</div>
					<MaintenanceBanner className="mb-0" />
					{children}
				</div>
			</main>
			<div className="@container">
				<Credits className="justify-center px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" />
			</div>
		</div>
	);
}
