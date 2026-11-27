import { CircleIcon } from "./icons";
import { createShapeTool } from "./shapeTool";

export default createShapeTool({
  id: "circle",
  label: "Circle",
  shortcut: "c",
  order: 24,
  icon: <CircleIcon />,
  shape: "circle",
});
