import { widgetString, type WidgetNode } from "../../../shared/widget";
import { WidgetButton } from "./WidgetControls";

export function WidgetSuggestions({ root }: { root: WidgetNode }) {
  const children = root.children ?? [];
  const button = (node: WidgetNode) => (
    <WidgetButton
      key={node.id}
      actionRef={node.id}
      label={widgetString(node, "label")}
      iconStart={widgetString(node, "iconStart")}
      look="outline"
      suggestion={{ description: widgetString(node, "description") }}
    />
  );
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2">{children.slice(0, 3).map(button)}</div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-3">
        {children.slice(3).map(button)}
      </div>
    </div>
  );
}
