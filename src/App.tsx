import ContactForm from "./ContactForm";
import { profile } from "./profile";

export default function App() {
	return (
		<>
			<main>
				<section className="page">
					<p className="name">{profile.name}</p>
					<p className="role">{profile.role}</p>
					{profile.summary && (
						<p className="summary">{profile.summary}</p>
					)}
					{profile.links.length > 0 && (
						<ul className="links">
							{profile.links.map(link => (
								<li key={link.href}>
									<a href={link.href}>{link.label}</a>
								</li>
							))}
						</ul>
					)}
					<p className="email-wrap">
						<a className="email" href={`mailto:${profile.email}`}>
							{profile.email}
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
				No cookies. Approximate visit stats; honors GPC/DNT. Messages
				kept up to a year.
			</footer>
		</>
	);
}
