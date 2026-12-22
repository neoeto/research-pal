import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface SelectOption {
  value: string;
  label: string;
  hint?: string;
}

interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  variant?: "default" | "compact";
  className?: string;
}

export const Select: React.FC<SelectProps> = ({
  value,
  options,
  onChange,
  variant = "default",
  className = "",
}) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{
    left: number;
    top: number;
    width: number;
    upward: boolean;
  }>({ left: 0, top: 0, width: 160, upward: false });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const selected = options.find((o) => o.value === value) ?? options[0];

  const updatePos = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const estHeight = Math.min(260, options.length * 36 + 12);
    const upward =
      rect.bottom + estHeight + 12 > window.innerHeight &&
      rect.top > estHeight;
    setPos({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 150) - 8)),
      top: upward ? rect.top - 6 : rect.bottom + 6,
      width: Math.max(rect.width, 150),
      upward,
    });
  };

  useLayoutEffect(() => {
    if (open) updatePos();
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const onScrollOrResize = () => updatePos();
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open]);

  const isCompact = variant === "compact";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center justify-between gap-2 text-left transition-colors outline-none ${
          isCompact
            ? "h-6 px-2 rounded-md border text-[11.5px]"
            : "h-8 px-2.5 rounded-md border text-[12.5px] w-full"
        } ${className}`}
        style={{
          background: isCompact ? "transparent" : "var(--rp-canvas)",
          borderColor: open
            ? "var(--rp-border-strong)"
            : isCompact
            ? "transparent"
            : "var(--rp-border)",
          color: isCompact ? "var(--rp-text-secondary)" : "var(--rp-text)",
        }}
        onMouseEnter={(e) => {
          if (!open) {
            e.currentTarget.style.borderColor = "var(--rp-border-strong)";
            if (isCompact)
              e.currentTarget.style.background = "var(--rp-hover)";
          }
        }}
        onMouseLeave={(e) => {
          if (!open) {
            e.currentTarget.style.borderColor = isCompact
              ? "transparent"
              : "var(--rp-border)";
            if (isCompact) e.currentTarget.style.background = "transparent";
          }
        }}
      >
        <span className="truncate font-medium">{selected?.label ?? ""}</span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 16 16"
          fill="none"
          className="shrink-0 transition-transform duration-150"
          style={{
            color: "var(--rp-text-muted)",
            transform: open ? "rotate(180deg)" : "rotate(0deg)",
          }}
        >
          <path
            d="M4.5 6.5 8 10l3.5-3.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="fixed z-[95] rounded-lg border p-1 animate-in overflow-y-auto"
            style={{
              left: pos.left,
              top: pos.top,
              minWidth: pos.width,
              maxHeight: 260,
              transform: pos.upward ? "translateY(-100%)" : undefined,
              background: "var(--rp-surface)",
              borderColor: "var(--rp-border-strong)",
              boxShadow: "var(--rp-popover-shadow)",
            }}
          >
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-md text-left text-[12.5px] transition-colors"
                  style={{
                    background: active ? "var(--rp-active)" : "transparent",
                    color: "var(--rp-text)",
                    fontWeight: active ? 500 : 400,
                  }}
                  onMouseEnter={(e) => {
                    if (!active)
                      e.currentTarget.style.background = "var(--rp-hover)";
                  }}
                  onMouseLeave={(e) => {
                    if (!active)
                      e.currentTarget.style.background = "transparent";
                  }}
                >
                  <div className="min-w-0">
                    <div className="truncate">{opt.label}</div>
                    {opt.hint && (
                      <div
                        className="text-[11px] truncate"
                        style={{ color: "var(--rp-text-muted)" }}
                      >
                        {opt.hint}
                      </div>
                    )}
                  </div>
                  {active && (
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 16 16"
                      fill="none"
                      className="shrink-0"
                      style={{ color: "var(--rp-accent)" }}
                    >
                      <path
                        d="M3.5 8.2 6.5 11.2 12.5 4.8"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
};
