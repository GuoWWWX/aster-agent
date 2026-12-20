import { TASK_BOARD_PLUGIN_ID } from "@agent/protocol";
import { PanelsTopLeft } from "lucide-react";
import type { WorkbenchExtension } from "../../../shared/extensions/types.js";

/** Optional official workflow plugin contributing the top-level Task Board activity page. */
export const TASK_BOARD_WORKBENCH_EXTENSION: WorkbenchExtension = {
  id: TASK_BOARD_PLUGIN_ID,
  name: "任务看板",
  trustTier: "local",
  version: "1.0.0",
  activityPages: [
    {
      activity: "team",
      icon: PanelsTopLeft,
      iconMotion: "pulse",
      id: `${TASK_BOARD_PLUGIN_ID}.page`,
      label: "任务看板",
      order: 10,
      pluginId: TASK_BOARD_PLUGIN_ID,
    },
  ],
};
