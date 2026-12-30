import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { createSetupUser } from "src/api/backend";
import { ApiErrorContent, ErrorAlert, FormSubmit, HookForm, SwitchField, useAppForm } from "src/components";
import { PasswordInput } from "src/components/Form";
import { FieldMessage } from "src/components/Form/FieldMessage";
import { Suggestion } from "src/components/Form/UsernameSuggestion";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "src/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "src/components/ui/field";
import { Input } from "src/components/ui/input";
import { useAuthState } from "src/context";
import { useHealth } from "src/hooks";
import { intl, T } from "src/locale";
import { setupRequest, setupValidate } from "src/modules/AccountForms";
import { openMigration, PROJECTS } from "src/modules/Migration";
import { validations } from "src/modules/Validations";
import { showError } from "src/notifications";
import { AuthLayout } from "src/shell/AuthLayout";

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

export default function Setup() {
	const queryClient = useQueryClient();
	const { login } = useAuthState();
	const health = useHealth();
	const [errorMsg, setErrorMsg] = useState(null);
	const methods = useAppForm({
		defaultValues: { name: "", email: "", npmproUsername: "", password: "", takeOver: false },
		validate,
	});
	const {
		register,
		formState: { errors, isSubmitting },
	} = methods;

	const onSubmit = async (values) => {
		setErrorMsg(null);

		const { takeOver, password, user: payload } = setupRequest(values);

		try {
			const user = await createSetupUser(payload);
			if (health.data?.password === false) {
				window.location.href = "/api/oidc";
				// the browser leaves for the sign-in provider: the button stays busy until it has left
				return new Promise(() => undefined);
			}
			try {
				await login(user.email, password);
				// refetched so the health data says a user exists
				await queryClient.refetchQueries({ queryKey: ["health"] });
				// not awaited, and outside the errors of the form: the account is created, and this page is gone by now
				if (takeOver) openMigration().catch(() => showError(intl.formatMessage({ id: "error.chunk.text" })));
			} catch (err) {
				setErrorMsg(<ApiErrorContent error={err} />);
			}
		} catch (err) {
			setErrorMsg(<ApiErrorContent error={err} />);
		}
	};

	return (
		<AuthLayout width="md">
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
							placeholder={intl.formatMessage({ id: "user.new-password" })}
						/>
						{health.data?.password === false ? null : (
							<SwitchField
								{...register("takeOver")}
								id="takeOver"
								label={
									<T
										id="setup.take-over"
										data={{ npm: PROJECTS.npm.name, plus: PROJECTS.plus.name }}
									/>
								}
								hint={<T id="setup.take-over.hint" />}
							/>
						)}
					</CardContent>
					<CardFooter className="flex-col">
						<FormSubmit
							stacked
							className="w-full"
							messageId="form.fix-fields.continue"
							color="primary"
							size="lg"
							isLoading={isSubmitting}
							disabled={isSubmitting}
						>
							<T id="setup.create-account" />
						</FormSubmit>
					</CardFooter>
				</HookForm>
			</Card>
		</AuthLayout>
	);
}
