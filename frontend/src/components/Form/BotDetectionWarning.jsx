import { NoticeAlert } from "src/components/NoticeAlert";
import { useCrowdsecBotDetection } from "src/hooks";
import { T } from "src/locale";

const RULE_LINK = "https://github.com/TheBlackBush/NPMpro/wiki/CrowdSec-Bot-detection#turn-it-off-for-one-host";

/**
 * Below the switch that turns off bot detection: CrowdSec does not have the rule it needs, so the check stays on.
 * Nothing while that is not known. Render it only for an administrator with the switch on: it asks CrowdSec.
 */
function BotDetectionWarning() {
	const { data } = useCrowdsecBotDetection();
	if (data?.exemption !== "missing") return null;
	return (
		<NoticeAlert data-bot-detection-warning>
			<T id="host.flags.bot-detection-rule-missing" />{" "}
			<a href={RULE_LINK} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
				<T id="host.flags.bot-detection-rule-missing.link" />
			</a>
		</NoticeAlert>
	);
}

export { BotDetectionWarning };
