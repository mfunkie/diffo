// diffo frontend entry point. Bundled with `deno bundle --platform browser`
// (see scripts/build.ts); served by server/router.ts to both the browser
// (`deno task dev`) and the `deno desktop` webview.

// @ts-types="@types/react-dom/client"
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("missing element #root");
createRoot(root).render(<App />);
