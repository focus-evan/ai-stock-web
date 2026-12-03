import type { ReactNode } from "react";

interface PageHeadingProps {
	title: string
	actions?: ReactNode
}

export function PageHeading({ title, actions }: PageHeadingProps) {
	return (
		<header className="app-page-hero app-section-heading">
			<h1>{title}</h1>
			{actions && <div className="app-section-actions">{actions}</div>}
		</header>
	);
}
