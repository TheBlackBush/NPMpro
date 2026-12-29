/**
 * The underline of a menu link or a tab: it grows from the left under the pointer or the keyboard focus and stays under
 * the open one (aria-current on a link, the active state of a tab). The place of the line and its colour are the caller's.
 */
export const UNDERLINE =
	"after:absolute after:h-0.5 after:origin-left after:scale-x-0 after:opacity-100 after:transition-transform after:duration-200 after:ease-out hover:after:scale-x-100 focus-visible:after:scale-x-100 aria-[current=page]:after:scale-x-100 data-active:after:scale-x-100 motion-reduce:after:transition-none";
