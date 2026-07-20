"""Treemap template — hierarchy family.

Adapted from d3-graph-gallery.com (Yan Holtz) —
https://d3-graph-gallery.com/graph/treemap_basic.html (d3 v6 version:
d3.treemap() + root.sum()). The fetched source loads a flat parent/child
CSV via d3.csv() and reshapes it with d3.stratify(); since our data
arrives as a nested HierarchyData object already, d3.hierarchy(data.root)
is used directly in place of d3.stratify() — this is exactly the
"replace the remote data load, build d3.hierarchy(data.root) instead"
adaptation called for by every template in this family.
"""
from __future__ import annotations
from app.agents.d3.registry import D3Template, register
from app.agents.d3.templates._hierarchy import HierNode, HierNodeL2, HierarchyData


_HTML = """<!-- Adapted from d3-graph-gallery.com (Yan Holtz) — https://d3-graph-gallery.com/graph/treemap_basic.html -->
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<script src="https://d3js.org/d3.v7.min.js"></script>
<style>
  html, body { margin: 0; padding: 0; width: 100vw; height: 100vh; background: #FAF7F2; color: #1A3557; font-family: Georgia, 'Libre Caslon Text', serif; overflow: hidden; }
  #my_dataviz { width: 100vw; height: 100vh; }
  .chart-title { fill: #1A3557; font-size: 18px; text-anchor: middle; }
  .cell-label { fill: #1A3557; font-size: 12px; }
  .cell-rect { stroke: #FAF7F2; stroke-width: 2px; }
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
    .style("height", "100%")
  .append("g")
    .attr("transform", `translate(${margin.left},${margin.top})`);

svg.append("text")
  .attr("class", "chart-title")
  .attr("x", (width + margin.left + margin.right) / 2)
  .attr("y", -20)
  .text(data.title);

const root = d3.hierarchy(data.root)
  .sum(d => d.value || 0)
  .sort((a, b) => b.value - a.value);

d3.treemap()
  .size([width, height])
  .padding(4)
  (root);

const palette = ['#4A7FB5', '#7FA9D6', '#3D6690', '#A7C6E8', '#2C4A66'];

svg.selectAll("rect")
  .data(root.leaves())
  .join("rect")
    .attr("class", "cell-rect")
    .attr("x", d => d.x0)
    .attr("y", d => d.y0)
    .attr("width", d => d.x1 - d.x0)
    .attr("height", d => d.y1 - d.y0)
    .style("fill", (d, i) => palette[i % palette.length]);

svg.selectAll("text.cell-label")
  .data(root.leaves())
  .join("text")
    .attr("class", "cell-label")
    .attr("x", d => d.x0 + 6)
    .attr("y", d => d.y0 + 18)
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
        id="treemap",
        family="hierarchy",
        title="Treemap",
        when_to_use="Show part-to-whole proportions across named categories, nested by size.",
        data_requirements="A root node with named children each carrying a numeric value.",
        schema=HierarchyData,
        html_template=_HTML,
        golden_sample=golden_sample,
    )
)
