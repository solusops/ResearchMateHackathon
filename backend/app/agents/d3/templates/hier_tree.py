"""Tree (dendrogram) template — hierarchy family.

Adapted from d3-graph-gallery.com (Yan Holtz) —
https://d3-graph-gallery.com/graph/dendrogram_basic.html (d3 v6 version:
d3.cluster() + d3.hierarchy(), curved link path formula, node circles).
The fetched source loads a remote JSON via d3.json() and draws unlabeled
node circles; here the JSON is injected inline as HierarchyData and each
node additionally gets a text label (its `name`) so the tree is legible
as a study visual.
"""
from __future__ import annotations
from app.agents.d3.registry import D3Template, register
from app.agents.d3.templates._hierarchy import HierNode, HierNodeL2, HierarchyData


_HTML = """<!-- Adapted from d3-graph-gallery.com (Yan Holtz) — https://d3-graph-gallery.com/graph/dendrogram_basic.html -->
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<script src="https://d3js.org/d3.v7.min.js"></script>
<style>
  html, body { margin: 0; padding: 0; width: 100vw; height: 100vh; background: #FAF7F2; color: #1A3557; font-family: Georgia, 'Libre Caslon Text', serif; overflow: hidden; }
  #my_dataviz { width: 100vw; height: 100vh; }
  .chart-title { fill: #1A3557; font-size: 18px; text-anchor: middle; }
  .node-label { fill: #1A3557; font-size: 11px; }
  .link { fill: none; stroke: #4A7FB5; stroke-opacity: 0.6; }
</style>
</head>
<body>
<div id="my_dataviz"></div>
<script>

const data = __DATA__;

const margin = {top: 50, right: 160, bottom: 20, left: 60},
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
  .attr("x", width / 2)
  .attr("y", -20)
  .text(data.title);

const root = d3.hierarchy(data.root);

const cluster = d3.cluster()
  .size([height, width]);
cluster(root);

svg.selectAll(".link")
  .data(root.descendants().slice(1))
  .join("path")
    .attr("class", "link")
    .attr("d", d => "M" + d.y + "," + d.x
            + "C" + (d.parent.y + 50) + "," + d.x
            + " " + (d.parent.y + 150) + "," + d.parent.x
            + " " + d.parent.y + "," + d.parent.x);

const node = svg.selectAll(".node")
  .data(root.descendants())
  .join("g")
    .attr("class", "node")
    .attr("transform", d => `translate(${d.y},${d.x})`);

node.append("circle")
  .attr("r", 6)
  .style("fill", "#7FA9D6")
  .attr("stroke", "#1A3557")
  .style("stroke-width", 1.5);

node.append("text")
  .attr("class", "node-label")
  .attr("dy", "0.31em")
  .attr("x", d => d.children ? -10 : 10)
  .attr("text-anchor", d => d.children ? "end" : "start")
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
        id="tree",
        family="hierarchy",
        title="Tree (dendrogram)",
        when_to_use="Show a branching hierarchy (parent/child structure) with named nodes.",
        data_requirements="A single root node with nested named children (any depth).",
        schema=HierarchyData,
        html_template=_HTML,
        golden_sample=golden_sample,
    )
)
