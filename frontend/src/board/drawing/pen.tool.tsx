import { PenIcon } from "./icons";
import { createShapeTool } from "./shapeTool";

export default createShapeTool({
  id: "pen",
  label: "Freehand pen",
  shortcut: "p",
  order: 22,
  icon: <PenIcon />,
  shape: "freehand",
});
