"""Icicle template — hierarchy family.

TWO separate citations, for two separate parts of this template (this was
previously mis-cited: the whole file pointed at hier_sunburst.py's polar/arc
source for both the layout AND the rectangle-drawing, but that source never
draws a single rect):

1. LAYOUT COMPUTATION (d3.hierarchy().sum()/d3.partition()) — still traces
   to https://strongriley.github.io/d3/ex/sunburst.html (D3 v3
   d3.layout.partition()), same as hier_sunburst.py. Icicle and sunburst
   share the identical partition computation; only the drawing of the
   resulting x0/x1/y0/y1 bands differs (polar arcs vs. rectangles).

2. RECTANGLE-DRAWING (the `cell.append("rect")` block below) — now traces
   to a real, rectangle-specific icicle source: Mike Bostock's icicle gist,
   https://gist.github.com/mbostock/4347473 (D3 v3, `d3.layout.partition()
   .value(d => d.size)`, rects mapped `x=d.x / y=d.y / width=d.dx /
   height=d.dy`, fill `color((d.children ? d : d.parent).name)`, labels
   `translate(x + dx/2, y + dy/2) rotate(90)`). Once translated to v7's
   x0/x1/y0/y1 fields (the same v3->v7 field rename already used elsewhere
   in this file/hier_sunburst.py/hier_circle_pack.py:
   d.x/d.y/d.dx/d.dy -> d.x0/d.y0/(d.x1-d.x0)/(d.y1-d.y0)), the fill logic
   below (`color((d.children ? d : d.parent).data.name)`) is a 1:1 match
   for the fetched source's own fill logic. Two deliberate differences from
   the fetched source, both orientation choices rather than fabricated
   content: (a) this file swaps depth to run left-to-right instead of
   top-to-bottom (`d3.partition().size([height, width])` here vs. the
   source's `.size([width, height])`, and the cell transform is
   `translate(y0, x0)` here vs. the source's `translate(x, y)`) — both are
   standard, real icicle orientations, chosen here to match this app's
   other left-to-right hierarchy template (hier_tree.py); (b) labels here
   sit unrotated at the left edge of each (wide, short) horizontal band
   instead of the source's `rotate(90)` centered label (needed there
   because its bands are narrow vertical columns) — same label-placement
   *goal* (fit the node's name inside its own band), adapted to the
   opposite band shape.
"""
from __future__ import annotations
from app.agents.d3.registry import D3Template, register
from app.agents.d3.templates._hierarchy import HierNode, HierNodeL2, HierarchyData


_HTML = """<!-- Layout (d3.hierarchy/d3.partition): https://strongriley.github.io/d3/ex/sunburst.html (D3 v3, shared with hier_sunburst.py) -->
<!-- Rectangle drawing (rect x/y/width/height, fill-by-parent-or-self): https://gist.github.com/mbostock/4347473 (D3 v3 icicle, translated to v7 API + left-to-right orientation; see module docstring) -->
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<script src="https://d3js.org/d3.v7.min.js"></script>
<style>
  html, body { margin: 0; padding: 0; width: 100vw; height: 100vh; background: #FAF7F2; color: #1A3557; font-family: Georgia, 'Libre Caslon Text', serif; overflow: hidden; }
  #my_dataviz { width: 100vw; height: 100vh; }
  .chart-title { fill: #1A3557; font-size: 18px; text-anchor: middle; }
  .cell-rect { stroke: #FAF7F2; stroke-width: 1px; }
  .cell-label { fill: #1A3557; font-size: 11px; }
</style>
</head>
<body>
<div id="my_dataviz"></div>
<script>

const data = __DATA__;

const margin = {top: 50, right: 10, bottom: 10, left: 10},
    width = 960 - margin.left - margin.right,
    height = 600 - margin.top - margin.bottom;

const svg = d3.select("#my_dataviz")
  .append("svg")
    .attr("viewBox", `0 0 ${width + margin.left + margin.right} ${height + margin.top + margin.bottom}`)
    .attr("preserveAspectRatio", "xMidYMid meet")
    .style("width", "100%")
    .style("height", "100%");

svg.append("text")
  .attr("class", "chart-title")
  .attr("x", (width + margin.left + margin.right) / 2)
  .attr("y", 25)
  .text(data.title);

const g = svg.append("g")
  .attr("transform", `translate(${margin.left},${margin.top})`);

const root = d3.hierarchy(data.root)
  .sum(d => d.value || 0)
  .sort((a, b) => b.value - a.value);

// Rectangular partition: x0/x1 span the vertical (sibling) axis,
// y0/y1 span the horizontal (depth) axis.
d3.partition()
  .size([height, width])
  (root);

const palette = ['#4A7FB5', '#7FA9D6', '#3D6690', '#A7C6E8', '#2C4A66'];
const color = d3.scaleOrdinal(palette);

const cell = g.selectAll("g.cell")
  .data(root.descendants())
  .join("g")
    .attr("class", "cell")
    .attr("transform", d => `translate(${d.y0},${d.x0})`);

cell.append("rect")
  .attr("class", "cell-rect")
  .attr("width", d => d.y1 - d.y0)
  .attr("height", d => Math.max(0, d.x1 - d.x0 - 1))
  .style("fill", d => d.depth === 0 ? "#2C4A66" : color((d.children ? d : d.parent).data.name));

cell.append("text")
  .attr("class", "cell-label")
  .attr("x", 6)
  .attr("y", d => (d.x1 - d.x0) / 2)
  .attr("dy", "0.31em")
  .text(d => d.data.name);

</script>
</body>
</html>
"""

golden_sample = HierarchyData(
    title="Demo",
    root=HierNode(
        name="Root",
        children=[
            HierNodeL2(name="A", value=10),
            HierNodeL2(name="B", value=20),
        ],
    ),
)

register(
    D3Template(
        id="icicle",
        family="hierarchy",
        title="Icicle",
        when_to_use="Show a hierarchy as stacked horizontal bands, depth left-to-right, sized by value.",
        data_requirements="A root node with named children each carrying a numeric value.",
        schema=HierarchyData,
        html_template=_HTML,
        golden_sample=golden_sample,
    )
)
