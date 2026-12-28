import React from "react";
import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react";

export type AlertVariant = "error" | "warning" | "success" | "info";

interface AlertBannerProps {
  variant?: AlertVariant;
  children: React.ReactNode;
  className?: string;
}

const VARIANT_STYLES: Record<
  AlertVariant,
  { backgroundColor: string; borderColor: string; color: string }
> = {
  error: {
    backgroundColor: "#FEE2E2",
    borderColor: "#EF4444",
    color: "#991B1B"
  },
  warning: {
    backgroundColor: "#FEF3C7",
    borderColor: "#F59E0B",
    color: "#92400E"
  },
  success: {
    backgroundColor: "#D1FAE5",
    borderColor: "#10B981",
    color: "#065F46"
  },
  info: {
    backgroundColor: "#DBEAFE",
    borderColor: "#3B82F6",
    color: "#1E40AF"
  }
};

export const AlertBanner: React.FC<AlertBannerProps> = ({
  variant = "info",
  children,
  className = ""
}) => {
  const palette = VARIANT_STYLES[variant];
  const isAlert = variant === "error" || variant === "warning";

  const Icon =
    variant === "error"
      ? XCircle
      : variant === "warning"
      ? AlertTriangle
      : variant === "success"
      ? CheckCircle2
      : Info;

  return (
    <div
      role={isAlert ? "alert" : "status"}
      style={{
        backgroundColor: palette.backgroundColor,
        borderColor: palette.borderColor,
        color: palette.color
      }}
      className={`w-full min-w-0 break-words rounded-xl border px-3.5 py-2.5 text-xs font-mono leading-relaxed flex items-start gap-2.5 shadow-sm ${
        variant === "error" ? "font-bold" : "font-semibold"
      } ${className}`}
    >
      <Icon className="w-4 h-4 shrink-0 mt-0.5" style={{ color: palette.color }} />
      <div className="min-w-0 flex-1 break-words">{children}</div>
    </div>
  );
};
