import ContactForm from "./ContactForm";

export default function App() {
	return (
		<>
			<main>
				<section className="page">
					<p className="name">Justin Edwards</p>
					<p className="role">Platform Engineer</p>
					<p className="email-wrap">
						<a className="email" href="mailto:justin@jedwards.cc">
							justin@jedwards.cc
						</a>
					</p>
					<a
						className="scroll-hint"
						href="#contact"
						aria-label="Scroll to the contact form"
					>
						<svg
							viewBox="0 0 24 24"
							width="20"
							height="20"
							aria-hidden="true"
						>
							<path
								d="M6 9l6 6 6-6"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.5"
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						</svg>
					</a>
				</section>
				<section
					id="contact"
					className="contact"
					aria-labelledby="contact-title"
				>
					<h2 id="contact-title" className="contact-title">
						Get in touch
					</h2>
					<ContactForm />
				</section>
			</main>
			<footer className="privacy">
				No cookies. Anonymous visit stats (approximate location and
				network). Honors Global Privacy Control and Do Not Track.
				Messages are kept up to a year, only to reply.
			</footer>
		</>
	);
}
