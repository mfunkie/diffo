import React, { type ReactNode } from "react";
import type { StyleDesc } from "@gpuix/react";
import { colors, font, row } from "../theme";

export function Label(
  { children, muted = false, style }: {
    children: ReactNode;
    muted?: boolean;
    style?: StyleDesc;
  },
) {
  return (
    <text
      style={{
        color: muted ? colors.textMuted : colors.text,
        fontFamily: font.sans,
        fontSize: 13,
        ...style,
      }}
    >
      {children}
    </text>
  );
}

export type ButtonTone = "default" | "primary" | "success" | "danger" | "quiet";

const buttonColors: Record<
  ButtonTone,
  { bg: string; hover: string; text: string; border: string }
> = {
  default: {
    bg: colors.panelRaised,
    hover: "#292d36",
    text: colors.text,
    border: colors.border,
  },
  primary: {
    bg: "#2f6fcc",
    hover: "#3d7ddd",
    text: "#ffffff",
    border: "#4a82d2",
  },
  success: {
    bg: colors.successMuted,
    hover: "#205039",
    text: colors.success,
    border: "#2d6044",
  },
  danger: {
    bg: colors.dangerMuted,
    hover: "#5b2c28",
    text: colors.danger,
    border: "#6e3530",
  },
  quiet: {
    bg: "#00000000",
    hover: colors.panelRaised,
    text: colors.textMuted,
    border: "#00000000",
  },
};

export function Button({
  children,
  onClick,
  tone = "default",
  selected = false,
  testId,
  style,
}: {
  children: ReactNode;
  onClick?: () => void;
  tone?: ButtonTone;
  selected?: boolean;
  testId?: string;
  style?: StyleDesc;
}) {
  const palette = buttonColors[tone];
  return (
    <div
      testId={testId}
      onClick={onClick}
      style={{
        ...row,
        justifyContent: "center",
        paddingTop: 7,
        paddingBottom: 7,
        paddingLeft: 11,
        paddingRight: 11,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: selected ? colors.accent : palette.border,
        backgroundColor: selected ? colors.accentMuted : palette.bg,
        cursor: "pointer",
        userSelect: "none",
        hover: { backgroundColor: selected ? "#304b74" : palette.hover },
        active: { opacity: 0.82 },
        ...style,
      }}
    >
      <text
        style={{
          color: selected ? colors.accent : palette.text,
          fontFamily: font.sans,
          fontSize: 12,
          fontWeight: "600",
        }}
      >
        {children}
      </text>
    </div>
  );
}

export function TextInput({
  value,
  onChange,
  onSubmit,
  placeholder,
  testId,
  style,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: (value: string) => void;
  placeholder?: string;
  testId?: string;
  style?: StyleDesc;
}) {
  return (
    <input
      testId={testId}
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(String(event.value ?? ""))}
      onSubmit={(event) => onSubmit?.(String(event.value ?? value))}
      style={{
        flexGrow: 1,
        minWidth: 0,
        height: 34,
        paddingLeft: 10,
        paddingRight: 10,
        borderRadius: 7,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.input,
        color: colors.text,
        fontFamily: font.sans,
        fontSize: 13,
        ...style,
      }}
    />
  );
}

export function Rule() {
  return (
    <div style={{ height: 1, flexShrink: 0, backgroundColor: colors.border }} />
  );
}

export function EmptyState(
  { title, detail }: { title: string; detail: string },
) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        flexGrow: 1,
        gap: 8,
        padding: 32,
      }}
    >
      <Label style={{ fontSize: 15, fontWeight: "600" }}>{title}</Label>
      <Label muted style={{ textAlign: "center", lineHeight: 20 }}>
        {detail}
      </Label>
    </div>
  );
}
