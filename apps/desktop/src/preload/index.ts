import { contextBridge } from "electron";

import { installGuestElements } from "./guest-elements.js";
import { createDesktopBridge } from "./api.js";

installGuestElements();
contextBridge.exposeInMainWorld("agentDesktop", createDesktopBridge());
