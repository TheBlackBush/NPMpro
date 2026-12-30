import { intl, T } from "src/locale";
import { unlisted } from "src/modules/Migration";

/**
 * Notes of the preview: what each means, with the names of the items it is about
 *
 * @param {Object} props
 * @param {string} props.titleId
 * @param {Array<{ code: string, count: number, names: string[] }>} props.notes
 */
function Notes({ titleId, notes }) {
	if (notes.length === 0) return null;
	return (
		<div className="mb-3">
			<h3 className="mb-1 text-sm font-bold">
				<T id={titleId} />
			</h3>
			<ul
				// biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region needs the focus for keyboard scrolling
				tabIndex={0}
				aria-label={intl.formatMessage({ id: titleId })}
				className="mb-0 max-h-64 list-disc overflow-auto rounded-lg border py-2 pr-3 pl-8 text-sm"
			>
				{notes.map(({ code, count, names }) => (
					<li key={code} className="mb-1 wrap-anywhere">
						<T id={`migration.note.${code}`} data={{ count }} />
						<div className="text-muted-foreground">
							{names.join(", ")}
							{unlisted(names, count) > 0 ? (
								<div>
									<T id="migration.preview.more" data={{ count: unlisted(names, count) }} />
								</div>
							) : null}
						</div>
					</li>
				))}
			</ul>
		</div>
	);
}

export { Notes };
