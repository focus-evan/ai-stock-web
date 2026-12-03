import type { AlertProps } from "antd";
import type { ReactNode } from "react";
import { Alert, Button, Popover, Space } from "antd";
import { useState } from "react";

const detailStyle = {
	maxWidth: "min(460px, calc(100vw - 56px))",
	maxHeight: "min(360px, 48vh)",
	overflow: "auto",
	overflowWrap: "anywhere",
	whiteSpace: "pre-wrap",
} as const;

export function DetailsButton({ children, label = "查看详情" }: { children: ReactNode, label?: string }) {
	const [open, setOpen] = useState(false);
	return (
		<Popover open={open} onOpenChange={setOpen} trigger="click" placement="bottomRight" destroyOnHidden content={<div style={detailStyle}>{children}</div>}>
			<Button type="link" size="small" aria-expanded={open}>{label}</Button>
		</Popover>
	);
}

export function StatusNotice({ description, action, ...alert }: AlertProps) {
	const details = description ? <DetailsButton>{description}</DetailsButton> : null;
	return (
		<Alert
			{...alert}
			action={action && details
				? (
					<Space wrap>
						{action}
						{details}
					</Space>
				)
				: action || details}
		/>
	);
}
