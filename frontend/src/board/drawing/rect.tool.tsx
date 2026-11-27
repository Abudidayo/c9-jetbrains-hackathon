import { RectIcon } from "./icons";
import { createShapeTool } from "./shapeTool";

export default createShapeTool({
  id: "rect",
  label: "Rectangle",
  shortcut: "r",
  order: 23,
  icon: <RectIcon />,
  shape: "rect",
});
