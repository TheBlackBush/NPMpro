import { useEffect, useState } from "react";
import { cn } from "src/lib/utils";
import { intl } from "src/locale";
import { importOptional } from "src/modules/ChunkReload";
import { createStrengthMeter, ownWords } from "src/modules/PasswordStrength";

const SEGMENTS = [1, 2, 3, 4];
const COLORS = { weak: "bg-destructive", fair: "bg-warning", good: "bg-success", strong: "bg-success" };
// how long after the last key a screen reader is told
const SETTLE_MS = 1000;

// the scoring library is a chunk of its own, and the form works without it
const loadChecker = () => importOptional(() => import("src/modules/PasswordChecker"));

// the text once typing has paused; emptied at once
function useSettled(text, typed) {
	const [settled, setSettled] = useState("");
	// biome-ignore lint/correctness/useExhaustiveDependencies: each key starts the pause again
	useEffect(() => {
		if (!text) {
			setSettled("");
			return;
		}
		const timer = setTimeout(() => setSettled(text), SETTLE_MS);
		return () => clearTimeout(timer);
	}, [text, typed]);
	return settled;
}

/**
 * How strong a new password is: four segments, the word and one tip. Advice only: it never blocks a save. Nothing
 * shows for an empty field or without the scoring library. The password stays in the browser.
 *
 * @param {Object} props
 * @param {string} props.password
 * @param {string} [props.email]     the account's, when known: its own words count against the password
 * @param {string} [props.username]
 * @param {string} [props.name]
 */
function PasswordStrength({ password, email, username, name }) {
	const [measure] = useState(() => createStrengthMeter(loadChecker));
	const [result, setResult] = useState(null);

	useEffect(() => {
		measure(password, ownWords({ email, username, name }), setResult);
	}, [measure, password, email, username, name]);

	const shown = password ? result : null;
	const label = shown
		? intl.formatMessage({ id: "password-strength.label" }, { strength: intl.formatMessage({ id: shown.labelId }) })
		: "";
	const tip = shown?.tipId ? intl.formatMessage({ id: shown.tipId }) : "";
	const spoken = useSettled([label, tip].filter(Boolean).join(". "), password);

	return (
		<>
			{shown ? (
				// its own text colours: an invalid field turns everything in it red
				<div
					className="flex flex-col gap-1.5 text-sm text-foreground"
					data-testid="password-strength"
					data-strength={shown.strength}
				>
					<div className="grid grid-cols-4 gap-1" aria-hidden="true">
						{SEGMENTS.map((segment) => (
							<span
								key={segment}
								className={cn(
									"h-1.5 rounded-full",
									segment <= shown.bars ? COLORS[shown.strength] : "bg-muted",
								)}
							/>
						))}
					</div>
					{/* read out by the region below, once typing pauses */}
					<div className="wrap-break-word" aria-hidden="true">
						<p className="m-0 font-medium">{label}</p>
						{tip ? <p className="m-0 text-muted-foreground">{tip}</p> : null}
					</div>
				</div>
			) : null}
			{/* always there: a region added together with its text is often not announced */}
			<span className="sr-only" aria-live="polite">
				{spoken}
			</span>
		</>
	);
}

export { PasswordStrength };
