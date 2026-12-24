import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles/global.css";
import "./styles/surfaces.css";
import "./styles/settings.css";
import "./styles/workspace-modules.css";
import "./styles/rounded.css";
import "./styles/menu-theme.css";
// 2.18.40 appearance upgrades, one file per area, after every other sheet.
import "./styles/appearance/visualizer.css";
import "./styles/appearance/color.css";
import "./styles/appearance/background.css";
import "./styles/appearance/nowplaying.css";
import "./styles/appearance/library.css";
import "./styles/appearance/chrome.css";
import "./styles/appearance/aero.css";
import "./styles/skins.css";
import "./styles/cafe.css";
import "./styles/snow.css";
import "./styles/lamb.css";
import { trackDevicePixel } from "./utils/devicePixel";

trackDevicePixel();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode><App /></React.StrictMode>
);
