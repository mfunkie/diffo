import React from "react";
import { render } from "@gpuix/react";
import { App } from "./app";
import { DiffoRuntime } from "./runtime";

const runtime = globalThis as typeof globalThis & {
  __diffoRuntime?: DiffoRuntime;
  __diffoExitRegistered?: boolean;
};
const diffo = runtime.__diffoRuntime ?? await DiffoRuntime.start();
runtime.__diffoRuntime = diffo;
if (!runtime.__diffoExitRegistered) {
  process.once("exit", () => diffo.stop());
  runtime.__diffoExitRegistered = true;
}

render(<App runtime={diffo} />, {
  title: "diffo",
  width: 1480,
  height: 980,
  titlebarTransparent: true,
  windowBackground: "blurred",
  trafficLightX: 16,
  trafficLightY: 20,
});
