import Markdown from "markdown-to-jsx";

// a code block can scroll sideways, so it takes the keyboard focus like the app's code boxes
const OPTIONS = {
	disableParsingRawHTML: true,
	overrides: {
		pre: {
			props: {
				tabIndex: 0,
				className: "outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
			},
		},
	},
};

// The help document's markdown, in a chunk of its own (loaded with the first help window)
export default function HelpMarkdown({ text }) {
	return <Markdown options={OPTIONS}>{text}</Markdown>;
}
