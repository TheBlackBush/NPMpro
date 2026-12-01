import { Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "src/components";
import {
	Command,
	CommandEmpty,
	CommandGroup,
	CommandInput,
	CommandItem,
	CommandList,
	CommandSeparator,
} from "src/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "src/components/ui/popover";
import { useDnsCredentials, useDnsProviders } from "src/hooks";
import { intl, T } from "src/locale";
import { showDnsCredentialModal } from "src/modals";

// the search field shows from this many credentials up
const SEARCH_FROM = 8;

/**
 * The Add domains button of the Domains tab: it asks which credential the domains go to and opens that credential's
 * window (a saved one loads the provider's domains once, a new one has Name first and then the Domains field).
 *
 * @param {Object} props
 * @param {string} [props.size]  the button size
 */
export function AddDomainsMenu({ size }) {
	const [open, setOpen] = useState(false);
	const { data, isPending } = useDnsCredentials();
	const { data: providers } = useDnsProviders();
	const credentials = data ?? [];
	const providerName = (id) => providers?.find((p) => p.id === id)?.name ?? id;
	const choose = (id) => {
		setOpen(false);
		showDnsCredentialModal(id, { openDomains: true });
	};
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Button color="primary" size={size}>
					<Plus data-icon="inline-start" aria-hidden="true" />
					<T id="dns-domains.add" />
				</Button>
			</PopoverTrigger>
			<PopoverContent align="end" className="w-72 p-0">
				<Command>
					{/* always there, so the arrow keys and Enter reach the list (focus lands on the input and the screen
					    reader gets the active option); below SEARCH_FROM it is only visually hidden */}
					<div className={credentials.length >= SEARCH_FROM ? undefined : "sr-only"}>
						<CommandInput
							aria-label={intl.formatMessage({ id: "dns-domains.add.search" })}
							placeholder={intl.formatMessage({ id: "dns-domains.add.search" })}
						/>
					</div>
					<CommandList aria-label={intl.formatMessage({ id: "dns-domains.add.choose" })}>
						<CommandEmpty>
							<T id="dns-domains.add.none-found" />
						</CommandEmpty>
						{credentials.length > 0 ? (
							<CommandGroup heading={intl.formatMessage({ id: "dns-domains.add.choose" })}>
								{credentials.map((credential) => (
									<CommandItem
										key={credential.id}
										value={`${credential.name} ${providerName(credential.provider)} ${credential.id}`}
										disabled={Boolean(credential.decryptError)}
										onSelect={() => choose(credential.id)}
									>
										<span className="min-w-0 flex-1 truncate">
											{credential.name || `#${credential.id}`}
										</span>
										<span className="truncate text-muted-foreground text-xs">
											{credential.decryptError
												? intl.formatMessage({ id: "dns-credentials.decrypt-error-short" })
												: providerName(credential.provider)}
										</span>
									</CommandItem>
								))}
							</CommandGroup>
						) : null}
						{isPending ? (
							<div className="px-2 py-1.5 text-muted-foreground text-sm" role="status">
								<T id="dns-domains.add.loading" />
							</div>
						) : null}
						{credentials.length > 0 ? <CommandSeparator /> : null}
						<CommandGroup forceMount>
							<CommandItem value="new-credential" forceMount onSelect={() => choose("new")}>
								<Plus aria-hidden="true" />
								<T id="dns-domains.add.new-credential" />
							</CommandItem>
						</CommandGroup>
					</CommandList>
				</Command>
			</PopoverContent>
		</Popover>
	);
}
