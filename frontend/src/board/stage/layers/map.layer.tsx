import { Rect, Shape } from "react-konva";
import type Konva from "konva";
import { getSchematic, type MapInfo } from "@/maps";
import { useBoardGeometry } from "../boardView";
import { LAYER_ORDER, type BoardLayerDefinition } from "../layerTypes";
import { ScreenAnchor } from "../ScreenAnchor";
import { MAP_SIZE } from "../viewMath";

const FRAME_STROKE = "#384152";
const GRID_CELLS = 16;

function MapImage({ image }: { image: HTMLImageElement }) {
  return (
    <Shape
      listening={false}
      perfectDrawEnabled={false}
      sceneFunc={(context) => {
        // "high" resamples a 1024 px source down to the screen with a proper filter instead of aliasing.
        const native = context._context;
        native.imageSmoothingEnabled = true;
        native.imageSmoothingQuality = "high";
        context.drawImage(image, 0, 0, MAP_SIZE, MAP_SIZE);
      }}
    />
  );
}

/** Same size and place as the image, so nothing shifts when the art arrives. */
function Placeholder() {
  return (
    <Rect
      width={MAP_SIZE}
      height={MAP_SIZE}
      fill="#121821"
      stroke={FRAME_STROKE}
      strokeWidth={1}
      strokeScaleEnabled={false}
      listening={false}
    />
  );
}

function drawGrid(context: Konva.Context, shape: Konva.Shape, step: number) {
  context.beginPath();
  for (let i = step; i < MAP_SIZE; i += step) {
    context.moveTo(i, 0);
    context.lineTo(i, MAP_SIZE);
    context.moveTo(0, i);
    context.lineTo(MAP_SIZE, i);
  }
  context.strokeShape(shape);
}

/** The map as a plain labelled grid: the callouts are the points. Used when the art is off or did not load. */
function Schematic({ map }: { map: MapInfo }) {
  const schematic = getSchematic(map);
  return (
    <>
      <Rect
        width={MAP_SIZE}
        height={MAP_SIZE}
        fillLinearGradientStartPoint={{ x: 0, y: 0 }}
        fillLinearGradientEndPoint={{ x: MAP_SIZE, y: MAP_SIZE }}
        fillLinearGradientColorStops={[0, "#161d29", 1, "#0f141c"]}
        listening={false}
      />
      <Shape
        listening={false}
        stroke="rgb(140 160 190 / 11%)"
        strokeWidth={1}
        strokeScaleEnabled={false}
        sceneFunc={(context, shape) => drawGrid(context, shape, MAP_SIZE / GRID_CELLS)}
      />
      <Shape
        listening={false}
        stroke="rgb(140 160 190 / 24%)"
        strokeWidth={1}
        strokeScaleEnabled={false}
        sceneFunc={(context, shape) => drawGrid(context, shape, MAP_SIZE / 4)}
      />
      <Rect
        width={MAP_SIZE}
        height={MAP_SIZE}
        stroke={FRAME_STROKE}
        strokeWidth={1}
        strokeScaleEnabled={false}
        listening={false}
      />
      {schematic?.points.map((point) => (
        <ScreenAnchor key={point.label} x={point.nx * MAP_SIZE} y={point.ny * MAP_SIZE} listening={false}>
          <Shape
            listening={false}
            fill="#4ea7fc"
            stroke="#0b0e13"
            strokeWidth={1.5}
            sceneFunc={(context, shape) => {
              context.beginPath();
              context.arc(0, 0, 3.5, 0, Math.PI * 2);
              context.fillStrokeShape(shape);
            }}
          />
        </ScreenAnchor>
      ))}
    </>
  );
}

function MapLayer() {
  const { map, mapImage } = useBoardGeometry();
  if (mapImage.status === "loaded" && mapImage.image) return <MapImage image={mapImage.image} />;
  if (mapImage.status === "failed") return <Schematic map={map} />;
  return <Placeholder />;
}

const mapLayer: BoardLayerDefinition = {
  id: "map",
  order: LAYER_ORDER.map,
  Component: MapLayer,
  listening: false,
};

export default mapLayer;
