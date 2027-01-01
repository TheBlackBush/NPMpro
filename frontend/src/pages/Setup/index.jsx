import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useWatch } from "react-hook-form";
import { createSetupUser } from "src/api/backend";
import { ApiErrorContent, ErrorAlert, FormSubmit, HookForm, SwitchField, useAppForm } from "src/components";
import { PasswordInput, PasswordStrength, useRecheckDependent } from "src/components/Form";
import { FieldMessage } from "src/components/Form/FieldMessage";
import { Suggestion } from "src/components/Form/UsernameSuggestion";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "src/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "src/components/ui/field";
import { Input } from "src/components/ui/input";
import { useAuthState } from "src/context";
import { useHealth } from "src/hooks";
import { intl, T } from "src/locale";
import { setupRequest, setupValidate } from "src/modules/AccountForms";
import { importOptional } from "src/modules/ChunkReload";
import { PROJECTS } from "src/modules/Migration";
import { validations } from "src/modules/Validations";
import { showError } from "src/notifications";
import { AuthLayout } from "src/shell/AuthLayout";
import { SetupSteps } from "./SetupSteps";

const validate = setupValidate(validations);

/** A labelled text input with its error and hint under it, for the setup form */
function TextField({ id, type = "text", labelId, hintId, required = true, register, error, ...inputProps }) {
	const describedBy = [error ? `${id}-error` : null, hintId ? `${id}-hint` : null].filter(Boolean).join(" ");
	return (
		<Field data-invalid={error ? true : undefined}>
			<FieldLabel htmlFor={id}>
				<T id={labelId} />
			</FieldLabel>
			<Input
				{...inputProps}
				{...register(id)}
				id={id}
				type={type}
				required={required}
				aria-invalid={error ? "true" : undefined}
				aria-describedby={describedBy || undefined}
				placeholder={intl.formatMessage({ id: labelId })}
			/>
			{error ? <FieldMessage id={`${id}-error`}>{error.message}</FieldMessage> : null}
			{hintId ? (
				<FieldDescription id={`${id}-hint`}>
					<T id={hintId} />
				</FieldDescription>
			) : null}
		</Field>
	);
}

// under the password: its strength against the form's own words. A changed email address or username, typed or
// suggested, checks the password again (the sign-in name rule).
function SetupStrength() {
	const [password, email, username, name] = useWatch({ name: ["password", "email", "npmproUsername", "name"] });
	const recheckPassword = useRecheckDependent("password");
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs for a change of the two, not for a new function
	useEffect(() => {
		recheckPassword();
	}, [email, username]);
	return <PasswordStrength password={password} email={email} username={username} name={name} />;
}

/**
 * Creates the first administrator and, only when the switch is on, takes over an older installation as a second step on
 * the same page
 *
 * @param {Object}   props
 * @param {Function} props.onTakingOver  (boolean) => void: true keeps this page although the account exists
 */
export default function Setup({ onTakingOver }) {
	const queryClient = useQueryClient();
	const { login } = useAuthState();
	const health = useHealth();
	const [errorMsg, setErrorMsg] = useState(null);
	// the second step, once the account exists
	const [Takeover, setTakeover] = useState(null);
	const methods = useAppForm({
		defaultValues: { name: "", email: "", npmproUsername: "", password: "", takeOver: false },
		validate,
	});
	const {
		register,
		control,
		formState: { errors, isSubmitting },
	} = methods;
	const wantsTakeover = useWatch({ control, name: "takeOver" });

	// a chunk of its own: most new instances never need it. Without it NPMpro opens, and Settings offers the takeover
	const loadTakeover = () =>
		importOptional(() => import("./TakeoverStep")).catch(() => {
			showError(intl.formatMessage({ id: "error.chunk.text" }));
			return null;
		});

	const onSubmit = async (values) => {
		setErrorMsg(null);

		const { takeOver, password, user: payload } = setupRequest(values);
		// from the start: the next health answer says that a user exists
		onTakingOver(takeOver);
		let stays = false;

		try {
			const user = await createSetupUser(payload);
			if (health.data?.password === false) {
				window.location.href = "/api/oidc";
				// the browser leaves for the sign-in provider: the button stays busy until it has left
				return new Promise(() => undefined);
			}
			try {
				await login(user.email, password);
				const step = takeOver ? await loadTakeover() : null;
				// refetched so the health data says a user exists
				await queryClient.refetchQueries({ queryKey: ["health"] });
				if (step) {
					stays = true;
					setTakeover(() => step.TakeoverStep);
				}
			} catch (err) {
				setErrorMsg(<ApiErrorContent error={err} />);
			}
		} catch (err) {
			setErrorMsg(<ApiErrorContent error={err} />);
		} finally {
			if (!stays) onTakingOver(false);
		}
	};

	if (Takeover) {
		return (
			// no language menu: its reload would end a running takeover before the move to a database server
			<AuthLayout width="lg" languages={false}>
				<SetupSteps current={2} />
				<Takeover onClose={() => onTakingOver(false)} />
			</AuthLayout>
		);
	}
	return (
		<AuthLayout width="md">
			{wantsTakeover ? <SetupSteps current={1} /> : null}
			<Card>
				<HookForm methods={methods} onSubmit={onSubmit} className="contents">
					<CardHeader className="text-center">
						<CardTitle role="heading" aria-level={1} className="text-xl">
							<T id="setup.title" />
						</CardTitle>
						<CardDescription>
							<T id="setup.preamble" />
						</CardDescription>
					</CardHeader>
					<CardContent className="flex flex-col gap-4">
						<ErrorAlert onClose={() => setErrorMsg(null)}>{errorMsg}</ErrorAlert>
						<TextField
							id="name"
							autoComplete="name"
							labelId="user.full-name"
							register={register}
							error={errors.name}
						/>
						<TextField
							id="email"
							type="email"
							autoComplete="username"
							labelId="email-address"
							register={register}
							error={errors.email}
						/>
						<TextField
							id="npmproUsername"
							autoComplete="off"
							autoCapitalize="none"
							autoCorrect="off"
							spellCheck={false}
							labelId="username"
							hintId="user.username.hint"
							required={false}
							register={register}
							error={errors.npmproUsername}
						/>
						<Suggestion />
						<PasswordInput
							{...register("password")}
							id="password"
							label={<T id="user.new-password" />}
							autoComplete="new-password"
							required
							error={errors.password?.message ?? null}
							below={<SetupStrength />}
							placeholder={intl.formatMessage({ id: "user.new-password" })}
						/>
						{health.data?.password === false ? null : (
							<SwitchField
								{...register("takeOver")}
								id="takeOver"
								label={<T id="migration.title" />}
								hint={
									wantsTakeover ? (
										<T id="setup.take-over.hint.on" />
									) : (
										<T
											id="setup.take-over.hint"
											data={{ npm: PROJECTS.npm.name, plus: PROJECTS.plus.name }}
										/>
									)
								}
							/>
						)}
					</CardContent>
					<CardFooter className="flex-col">
						<FormSubmit
							stacked
							className="w-full [&_button]:h-auto [&_button]:min-h-9 [&_button]:py-1.5 [&_button]:whitespace-normal"
							messageId="form.fix-fields.continue"
							color="primary"
							size="lg"
							isLoading={isSubmitting}
							disabled={isSubmitting}
						>
							<T id={wantsTakeover ? "setup.create-account.continue" : "setup.create-account"} />
						</FormSubmit>
					</CardFooter>
				</HookForm>
			</Card>
		</AuthLayout>
	);
}
