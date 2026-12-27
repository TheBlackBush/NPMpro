import { Info } from "lucide-react";
import { TapTooltip } from "src/components/TapTooltip";
import { cn } from "src/lib/utils";

/**
 * The small info icon beside a title; its tooltip explains the title.
 *
 * @param {Object} props
 * @param {*}      props.content     the tooltip's text
 * @param {string} props.labelledBy  the id of the title, which names the button
 * @param {string} [props.className]
 */
export function InfoTip({ content, labelledBy, className, ...rest }) {
	return (
		<TapTooltip content={content}>
			<button
				{...rest}
				type="button"
				aria-labelledby={labelledBy}
				className={cn(
					"inline-flex shrink-0 cursor-help items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
					className,
				)}
			>
				<Info aria-hidden="true" className="size-3.5" />
			</button>
		</TapTooltip>
	);
}
