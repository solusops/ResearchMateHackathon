"""Circle-pack template — hierarchy family.

Substitution note: d3-graph-gallery.com's "circular packing" pages
(https://d3-graph-gallery.com/graph/circularpacking_basic.html and
.../circularpacking_template.html) are all d3.forceSimulation() bubble
demos with flat dummy data, not d3.pack()/d3.hierarchy() layouts. Per the
brief's fallback instructions, adapted instead from a real, verified
d3.layout.pack() source — https://strongriley.github.io/d3/ex/pack.html
(D3 v3) — translating its exact sizing/value/label logic to the modern
v7 API 1:1:
  d3.layout.pack().size([w-4,h-4]).value(d => d.size)  -> d3.hierarchy(root).sum(d => d.value); d3.pack().size([w-4,h-4])
  pack.nodes(root) (flat array, v3)                     -> root.descendants() (v7)
  leaf label d.name.substring(0, d.r / 3)               -> same substring-by-radius truncation, unchanged
"""
from __future__ import annotations
from app.agents.d3.registry import D3Template, register
from app.agents.d3.templates._hierarchy import HierNode, HierNodeL2, HierarchyData


_HTML = """<!-- Adapted from https://strongriley.github.io/d3/ex/pack.html (D3 v3 d3.layout.pack(), translated to d3 v7 API) -->
<!-- d3-graph-gallery.com's circular-packing pages are force-simulation demos, not hierarchy layouts; see module docstring -->
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<script src="https://d3js.org/d3.v7.min.js"></script>
<style>
  html, body { margin: 0; padding: 0; width: 100vw; height: 100vh; background: #FAF7F2; color: #1A3557; font-family: Georgia, 'Libre Caslon Text', serif; overflow: hidden; }
  #my_dataviz { width: 100vw; height: 100vh; }
  .chart-title { fill: #1A3557; font-size: 18px; text-anchor: middle; }
  .node-circle { stroke: #1A3557; stroke-width: 1px; }
  .node-label { fill: #1A3557; text-anchor: middle; }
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

d3.pack()
  .size([width - 4, height - 4])
  .padding(3)
  (root);

const node = g.selectAll("g.node")
  .data(root.descendants())
  .join("g")
    .attr("class", "node")
    .attr("transform", d => `translate(${d.x},${d.y})`);

node.append("circle")
  .attr("class", "node-circle")
  .attr("r", d => d.r)
  .style("fill", d => d.children ? "#2C4A66" : "#4A7FB5")
  .style("fill-opacity", d => d.children ? 0.3 : 0.85);

node.filter(d => !d.children)
  .append("text")
    .attr("class", "node-label")
    .attr("dy", "0.31em")
    .style("font-size", d => Math.min(14, d.r / 2.5) + "px")
    .text(d => d.data.name.substring(0, d.r / 3));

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
        id="circle_pack",
        family="hierarchy",
        title="Circle packing",
        when_to_use="Show part-to-whole proportions as nested circles sized by value.",
        data_requirements="A root node with named children each carrying a numeric value.",
        schema=HierarchyData,
        html_template=_HTML,
        golden_sample=golden_sample,
    )
)
