import { Check } from "lucide-react";
import { cn } from "src/lib/utils";
import { intl, T } from "src/locale";

const STEPS = ["migration.preview.is-you", "migration.source.project"];

/**
 * The two steps of a setup with a takeover: the account and the old installation
 *
 * @param {Object} props
 * @param {1|2}    props.current
 */
export function SetupSteps({ current }) {
	return (
		<ol
			aria-label={intl.formatMessage({ id: "setup.steps" })}
			className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm font-medium"
		>
			{STEPS.map((labelId, index) => {
				const number = index + 1;
				return (
					<li
						key={labelId}
						aria-current={number === current ? "step" : undefined}
						className={cn("flex items-center gap-2", number > current && "text-muted-foreground")}
					>
						<span
							className={cn(
								"grid size-6 shrink-0 place-items-center rounded-full border text-xs",
								number <= current && "border-primary bg-primary text-primary-foreground",
							)}
						>
							{number < current ? <Check className="size-3.5" aria-hidden="true" /> : number}
						</span>
						<T id={labelId} />
						{number < current ? (
							<span className="sr-only">
								(<T id="settings.backup.done" />)
							</span>
						) : null}
					</li>
				);
			})}
		</ol>
	);
}
