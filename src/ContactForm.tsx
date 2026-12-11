import { type FormEvent, useState, useSyncExternalStore } from "react";
import { profile } from "./profile";

type Status = "idle" | "sending" | "sent" | "error";

/**
 * Posts to the /api/contact Pages Function (functions/api/contact.ts). The
 * server is the authority on validation; the native constraints here only
 * catch obvious mistakes before a round trip.
 *
 * The form is pre-rendered, so it exists before (or without) JavaScript. Its
 * fields stay disabled until hydration: a native submit would otherwise send
 * the message nowhere. method="post" is a backstop so that, even if a native
 * submit did happen, the fields never end up in the URL.
 */
const noop = () => () => {};

/**
 * false on the server and during hydration (React uses the server snapshot
 * there, so the markup matches), then true once React re-renders on the
 * client with the submit handler attached.
 */
function useHydrated(): boolean {
	return useSyncExternalStore(
		noop,
		() => true,
		() => false
	);
}

export default function ContactForm() {
	const [status, setStatus] = useState<Status>("idle");
	const hydrated = useHydrated();

	async function onSubmit(e: FormEvent<HTMLFormElement>) {
		e.preventDefault();
		const form = e.currentTarget;
		const data = new FormData(form);
		setStatus("sending");
		try {
			const res = await fetch("/api/contact", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					name: data.get("name"),
					email: data.get("email"),
					message: data.get("message"),
					website: data.get("website"),
				}),
			});
			if (!res.ok) throw new Error(`status ${res.status}`);
			form.reset();
			setStatus("sent");
		} catch {
			setStatus("error");
		}
	}

	return (
		<form className="contact-form" method="post" onSubmit={onSubmit}>
			<fieldset className="contact-fields" disabled={!hydrated}>
				<label className="field">
					<span>Name</span>
					<input
						name="name"
						autoComplete="name"
						required
						maxLength={100}
						pattern=".*\S.*"
					/>
				</label>
				<label className="field">
					<span>Email</span>
					<input
						name="email"
						type="email"
						autoComplete="email"
						required
						maxLength={254}
					/>
				</label>
				<label className="field">
					<span>Message</span>
					<textarea
						name="message"
						rows={5}
						required
						maxLength={5000}
					/>
				</label>
				{/* Honeypot: hidden from people and assistive tech; bots fill it. */}
				<div className="hp" aria-hidden="true">
					<label>
						Website
						<input
							name="website"
							type="text"
							tabIndex={-1}
							autoComplete="off"
						/>
					</label>
				</div>
				<button type="submit" disabled={status === "sending"}>
					{status === "sending" ? "Sending…" : "Send"}
				</button>
			</fieldset>
			<p className="form-status" role="status" aria-live="polite">
				{status === "sent" && "Thanks — your message was sent."}
				{status === "error" &&
					"Sorry, something went wrong. Please try again or email me directly."}
			</p>
			<noscript>
				<p className="form-status">{`Or email ${profile.email}`}</p>
			</noscript>
		</form>
	);
}
