import type { ReactNode } from "react";

import Icon, { type IconName } from "./Icon.tsx";

type Tone = "error" | "warning" | "success";

const TONES: Record<Tone, { box: string; icon: IconName; role?: "alert" | "status" }> = {
  error: { box: "border-red-200 bg-red-50 text-red-700", icon: "warning", role: "alert" },
  warning: { box: "border-amber-200 bg-amber-50 text-amber-800", icon: "warning" },
  success: { box: "border-green-200 bg-green-50 text-green-800", icon: "check", role: "status" },
};

const SIZES = {
  md: { box: "gap-2 px-3.5 py-2.5 text-sm", icon: "w-5 h-5" },
  lg: { box: "gap-3 p-4", icon: "w-6 h-6" },
};

interface NoticeProps {
  tone?: Tone;
  // An error is read aloud as soon as it appears, a success when the reader is idle
  role?: "alert" | "status";
  size?: keyof typeof SIZES;
  className?: string;
  children: ReactNode;
}

// The coloured box with an icon used for errors, warnings and confirmations
export default function Notice({ tone = "error", role, size = "md", className = "", children }: NoticeProps) {
  const style = TONES[tone];
  return (
    <div
      role={role ?? style.role}
      className={`flex items-center rounded-xl border ${style.box} ${SIZES[size].box} ${className}`}
    >
      <Icon name={style.icon} className={`${SIZES[size].icon} shrink-0`} />
      {children}
    </div>
  );
}
