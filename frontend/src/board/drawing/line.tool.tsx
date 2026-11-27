import { LineIcon } from "./icons";
import { createShapeTool } from "./shapeTool";

export default createShapeTool({
  id: "line",
  label: "Line",
  shortcut: "l",
  order: 21,
  icon: <LineIcon />,
  shape: "line",
});
