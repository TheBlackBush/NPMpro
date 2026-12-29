import { NoticeAlert } from "src/components/NoticeAlert";
import { T } from "src/locale";

const RULE_LINK = "https://github.com/TheBlackBush/NPMpro/wiki/CrowdSec-Bot-detection#turn-it-off-for-one-host";

/**
 * Below the switch that turns off bot detection while CrowdSec does not have the rule it needs: why the switch is
 * greyed out, or, for a host that has it on already, a warning that the check stays on
 *
 * @param {Object}  props
 * @param {string}  props.id  names the note for the switch it describes
 * @param {boolean} props.on  the switch is on
 */
function BotDetectionRuleNote({ id, on }) {
	const link = (
		<a href={RULE_LINK} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4">
			<T id="host.flags.bot-detection-rule-missing.link" />
		</a>
	);
	if (on) {
		return (
			<NoticeAlert id={id} data-bot-detection-warning>
				<T id="host.flags.bot-detection-rule-missing" /> {link}
			</NoticeAlert>
		);
	}
	return (
		<p id={id} className="text-muted-foreground text-sm" data-bot-detection-rule-first>
			<T id="host.flags.bot-detection-rule-first" /> {link}
		</p>
	);
}

export { BotDetectionRuleNote };
