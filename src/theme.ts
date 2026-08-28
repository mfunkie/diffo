import type { StyleDesc } from "@gpuix/react";

export const colors = {
  window: "#101216",
  panel: "#17191f",
  panelRaised: "#1d2027",
  border: "#2c3039",
  text: "#e8eaf0",
  textMuted: "#9198a5",
  accent: "#73a7ff",
  accentMuted: "#263b5d",
  success: "#55c985",
  successMuted: "#173a28",
  danger: "#ff7b72",
  dangerMuted: "#482522",
  warning: "#e7b55b",
  input: "#13151a",
};

export const font = {
  sans: "-apple-system, BlinkMacSystemFont, SF Pro Text",
  mono: "SFMono-Regular, Menlo, Monaco",
};

export const column: StyleDesc = {
  display: "flex",
  flexDirection: "column",
};

export const row: StyleDesc = {
  display: "flex",
  flexDirection: "row",
  alignItems: "center",
};
