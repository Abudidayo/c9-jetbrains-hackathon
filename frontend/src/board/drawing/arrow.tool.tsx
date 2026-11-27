import { ArrowIcon } from "./icons";
import { createShapeTool } from "./shapeTool";

export default createShapeTool({
  id: "arrow",
  label: "Arrow",
  shortcut: "a",
  order: 20,
  icon: <ArrowIcon />,
  shape: "arrow",
});
