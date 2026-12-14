// oxlint-disable react/forbid-component-props -- Dynamic CSS variables are passed to the underlying primitive.
"use client";

import {
  CheckCircleIcon,
  InfoIcon,
  SpinnerGapIcon,
  WarningOctagonIcon,
  WarningIcon,
} from "@phosphor-icons/react";
import { useTheme } from "next-themes";
import { useEffect, useRef, useState } from "react";
import { Toaster as Sonner, toast, useSonner, type ToasterProps, type ToastT } from "sonner";

function setDuration(notification: ToastT, duration: number) {
  const update = {
    success: toast.success,
    error: toast.error,
    warning: toast.warning,
    info: toast.info,
    loading: toast.loading,
    normal: toast,
    default: toast,
    action: toast,
  }[notification.type ?? "normal"];
  update(notification.title, {
    id: notification.id,
    dismissible: notification.dismissible ?? true,
    duration,
  });
}

function Toaster({ id, expand = false, duration = 4000, toastOptions, ...props }: ToasterProps) {
  const { theme = "system" } = useTheme();
  const [focused, setFocused] = useState(false);
  const { toasts } = useSonner();
  const paused = useRef(new Map<string | number, number>());
  const lifetime = toastOptions?.duration ?? duration;

  // Sonner pauses on hover and hidden tabs; keyboard focus needs the same protection.
  useEffect(() => {
    const liveIDs = new Set(toast.getToasts().map((item) => item.id));
    const active = toasts.filter(
      (item) => liveIDs.has(item.id) && (item.toasterId ?? "") === (id ?? ""),
    );
    const activeIDs = new Set(active.map((item) => item.id));
    for (const pausedID of paused.current.keys()) {
      if (!activeIDs.has(pausedID)) paused.current.delete(pausedID);
    }
    for (const notification of active) {
      const saved = paused.current.get(notification.id);
      if (focused) {
        if (saved === undefined) {
          if (notification.type === "loading" || notification.duration === Infinity) continue;
          paused.current.set(notification.id, notification.duration ?? lifetime);
        }
        if (notification.duration !== Infinity) setDuration(notification, Infinity);
      } else if (saved !== undefined) {
        paused.current.delete(notification.id);
        // Give the user a fresh reading window after leaving the stack.
        setDuration(notification, saved);
      }
    }
  }, [focused, toasts, id, lifetime]);

  useEffect(() => {
    const saved = paused.current;
    return () => {
      for (const notification of toast.getToasts()) {
        if ("dismiss" in notification) continue;
        const remaining = saved.get(notification.id);
        if (remaining !== undefined) setDuration(notification, remaining);
      }
      saved.clear();
    };
  }, []);

  const customStyle: React.CSSProperties & Record<`--${string}`, string | number> = {
    "--normal-bg": "var(--surface-overlay)",
    "--normal-text": "var(--surface-overlay-foreground)",
    "--normal-border": "var(--border)",
    "--border-radius": "var(--radius)",
  };

  return (
    <div
      onFocusCapture={() => {
        setFocused(true);
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        setFocused(false);
        // Sonner restores the old focus on blur; preserve an intentional move outside the stack.
        if (event.relatedTarget instanceof HTMLElement) event.relatedTarget.focus();
      }}
    >
      <Sonner
        {...(id === undefined ? {} : { id })}
        theme={theme === "dark" || theme === "light" ? theme : "system"}
        className="toaster group"
        closeButton={false}
        icons={{
          success: <CheckCircleIcon className="size-4 text-emerald-600 dark:text-emerald-400" />,
          info: <InfoIcon className="size-4" />,
          warning: <WarningIcon className="size-4" />,
          error: <WarningOctagonIcon className="size-4" />,
          loading: <SpinnerGapIcon className="size-4 animate-spin" />,
        }}
        style={customStyle}
        toastOptions={{
          ...toastOptions,
          classNames: {
            toast: "florets-toast",
            ...toastOptions?.classNames,
          },
        }}
        {...props}
        expand={focused || expand}
        duration={duration}
      />
    </div>
  );
}

export { Toaster };
