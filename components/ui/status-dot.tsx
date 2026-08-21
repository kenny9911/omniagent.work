import { clsx } from "clsx";

export function StatusDot({
  label,
  tone = "neutral",
  pulse = false,
}: {
  label: string;
  tone?: "neutral" | "success" | "warning" | "danger" | "info";
  pulse?: boolean;
}) {
  return (
    <span className={clsx("status-pill", `status-${tone}`, pulse && "is-pulsing")}>
      <span aria-hidden="true" />
      {label}
    </span>
  );
}
