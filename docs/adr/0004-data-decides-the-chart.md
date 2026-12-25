# 4. The data decides a widget's chart

Date: 2026-12-25. Status: accepted.

## Context

Hub widgets were each given a different chart for variety. Rendered with real-world shapes of data (long names,
many items, one point), charts covered their own numbers, labels piled up, and wide sizes stayed mostly empty.

## Decision

Widgets pick from a small set of chart types by what the data has to say: trend area, ranked bars, segmented bar,
treemap, heatmap, and gauge or ring. Two widgets may share a type. A flow chart is allowed only for agent runs, at
large sizes.

The same rule covers the charts on the feature pages, which have room for axes and labels.

## Consequences

- Funnel, radar, dot-ring, sunburst, lollipop and squares charts leave the Hub and the pages.
- Widgets stay distinct through colour, icon and layout, not through chart type.
- Each type is built once to handle collisions, so a fix reaches every widget that uses it.
- `@bklit/ui` draws only lines, areas and scatter plots (`web/src/ui/charts.tsx`). The rest is Orbit's own HTML and SVG
  (`web/src/ui/plot.tsx`), because only our own marks can measure their labels and stay inside the 130 KB chart budget.
