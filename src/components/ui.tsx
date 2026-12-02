import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  TextareaHTMLAttributes,
} from "react";
import Link from "next/link";

type ButtonVariant =
  | "primary"
  | "outline"
  | "lime"
  | "heroPrimary"
  | "heroOutline"
  | "ghost"
  | "destructive";
type ButtonSize = "sm" | "md" | "lg";

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-[#082a1c] text-white border border-transparent hover:bg-[#cdff8c] hover:text-[#082a1c] hover:border-[#cdff8c]",
  outline:
    "bg-white text-[#082a1c] border border-[#082a1c] hover:bg-[#cdff8c] hover:border-[#cdff8c] hover:text-[#082a1c]",
  lime:
    "bg-[#cdff8c] text-[#082a1c] border border-[#cdff8c] hover:bg-[#082a1c] hover:text-white hover:border-[#082a1c]",
  heroPrimary:
    "bg-white text-[#082a1c] border border-white hover:bg-[#cdff8c] hover:border-[#cdff8c] hover:text-[#082a1c] focus-visible:outline-[#cdff8c]",
  heroOutline:
    "bg-transparent text-white border border-white hover:bg-[#cdff8c] hover:border-[#cdff8c] hover:text-[#082a1c] focus-visible:outline-[#cdff8c]",
  ghost:
    "bg-transparent text-[#082a1c] border border-transparent hover:bg-[#f4f7f9]",
  destructive:
    "bg-[#a62619] text-white border border-transparent hover:bg-[#8c1f14]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "min-h-9 px-3.5 text-xs rounded-[10px]",
  md: "min-h-11 px-5 text-sm rounded-[12px]",
  lg: "min-h-12 px-6 text-sm rounded-[12px]",
};

export function buttonClasses(
  variant: ButtonVariant = "primary",
  size: ButtonSize = "md",
  extra = ""
): string {
  return `inline-flex items-center justify-center gap-2 font-semibold tracking-[-0.03em] transition-colors duration-200 disabled:opacity-55 disabled:pointer-events-none cursor-pointer ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${extra}`.trim();
}

export function Button({
  variant = "primary",
  size = "md",
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <button
      className={buttonClasses(variant, size, className)}
      {...props}
    >
      {children}
    </button>
  );
}

export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  className = "",
  children,
}: {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={buttonClasses(variant, size, className)}>
      {children}
    </Link>
  );
}

const FIELD_BASE_CLASSES =
  "block w-full min-h-12 rounded-[12px] border border-[#64707a] bg-white px-4 py-3 text-sm leading-5 text-[#082a1c] placeholder:text-[#525e67] transition-colors duration-150 hover:border-[#082a1c] focus:border-[#082a1c] focus:outline-none focus:ring-2 focus:ring-[#082a1c]/20 disabled:cursor-not-allowed disabled:bg-[#f4f7f9] disabled:text-[#525e67]";

export function Input({
  className = "",
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`${FIELD_BASE_CLASSES} ${className}`.trim()}
      {...props}
    />
  );
}

export function Textarea({
  className = "",
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={`${FIELD_BASE_CLASSES} min-h-[120px] resize-y ${className}`.trim()}
      {...props}
    />
  );
}
