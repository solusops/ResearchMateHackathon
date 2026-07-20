"""Sunburst template — hierarchy family.

Substitution note: d3-graph-gallery.com has no sunburst page
(https://d3-graph-gallery.com/graph/sunburst.html 404s, and the site's
"circular" pages are all force-simulation bubble charts, not partition
layouts). Per the brief's fallback instructions, adapted instead from a
real, verified d3.layout.partition()/d3.svg.arc() sunburst source —
https://strongriley.github.io/d3/ex/sunburst.html (D3 v3) — translating
its exact sizing/arc formulas to the modern v7 API 1:1:
  d3.layout.partition().size([2*Math.PI, r*r])   -> d3.partition().size([2*Math.PI, r*r])
  d.x / d.x+d.dx                                  -> d.x0 / d.x1
  d3.svg.arc().innerRadius(sqrt(d.y))             -> d3.arc().innerRadius(sqrt(d.y0))
  d3.svg.arc().outerRadius(sqrt(d.y+d.dy))        -> d3.arc().outerRadius(sqrt(d.y1))
This is the same radius-squared -> sqrt scaling (equal-area arcs) as the
fetched source, just renamed for v7's hierarchy node fields.
"""
from __future__ import annotations
from app.agents.d3.registry import D3Template, register
from app.agents.d3.templates._hierarchy import HierNode, HierNodeL2, HierarchyData


_HTML = """<!-- Adapted from https://strongriley.github.io/d3/ex/sunburst.html (D3 v3 partition+arc, translated to d3 v7 API) -->
<!-- d3-graph-gallery.com has no sunburst page; see module docstring for substitution details -->
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<script src="https://d3js.org/d3.v7.min.js"></script>
<style>
  html, body { margin: 0; padding: 0; width: 100vw; height: 100vh; background: #FAF7F2; color: #1A3557; font-family: Georgia, 'Libre Caslon Text', serif; overflow: hidden; }
  #my_dataviz { width: 100vw; height: 100vh; }
  .chart-title { fill: #1A3557; font-size: 18px; text-anchor: middle; }
  path.arc { stroke: #FAF7F2; stroke-width: 1px; }
</style>
</head>
<body>
<div id="my_dataviz"></div>
<script>

const data = __DATA__;

const width = 960,
    height = 600,
    radius = Math.min(width, height) / 2 - 40;

const svg = d3.select("#my_dataviz")
  .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("preserveAspectRatio", "xMidYMid meet")
    .style("width", "100%")
    .style("height", "100%");

svg.append("text")
  .attr("class", "chart-title")
  .attr("x", width / 2)
  .attr("y", 30)
  .text(data.title);

const g = svg.append("g")
  .attr("transform", `translate(${width / 2},${height / 2 + 20})`);

const root = d3.hierarchy(data.root)
  .sum(d => d.value || 0)
  .sort((a, b) => b.value - a.value);

d3.partition()
  .size([2 * Math.PI, radius * radius])
  (root);

const palette = ['#4A7FB5', '#7FA9D6', '#3D6690', '#A7C6E8', '#2C4A66'];
const color = d3.scaleOrdinal(palette);

const arc = d3.arc()
  .startAngle(d => d.x0)
  .endAngle(d => d.x1)
  .innerRadius(d => Math.sqrt(d.y0))
  .outerRadius(d => Math.sqrt(d.y1));

g.selectAll("path.arc")
  .data(root.descendants().filter(d => d.depth > 0))
  .join("path")
    .attr("class", "arc")
    .attr("d", arc)
    .style("fill", d => color((d.children ? d : d.parent).data.name));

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
        id="sunburst",
        family="hierarchy",
        title="Sunburst",
        when_to_use="Show a hierarchy radially, with each ring a level of depth and arc size proportional to value.",
        data_requirements="A root node with named children each carrying a numeric value.",
        schema=HierarchyData,
        html_template=_HTML,
        golden_sample=golden_sample,
    )
)
