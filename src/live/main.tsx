import { createRoot } from "react-dom/client";
import { LiveApp } from "./LiveApp";
import "./live.css";

createRoot(document.getElementById("live")!).render(<LiveApp />);
