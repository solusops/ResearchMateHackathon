"""Radial cluster (radial dendrogram) template — flow family.

Adapted from d3-graph-gallery.com (Yan Holtz) —
https://d3-graph-gallery.com/graph/dendrogram_radial_basic.html — the site's
real radial-dendrogram page (found after the site's `dendrogram.html` index
page 404s directly; discovered via search since it isn't linked from the
plain `dendrogram_basic.html` sibling used by hier_tree.py). Uses the exact
same layout function as hier_tree.py (`d3.cluster()`), but sized in polar
terms (`d3.cluster().size([360, radius])`, an angle in degrees crossed with
a radius) instead of hier_tree.py's rectangular `[height, width]`. Nodes are
positioned with the fetched source's `rotate(d.x - 90) translate(d.y, 0)`
transform (angle -> rotation, radius -> translation along the rotated axis)
and links are drawn with `d3.linkRadial().angle(d => d.x / 180 * Math.PI)
.radius(d => d.y)`, both used verbatim. Node circles keep this app's
existing cream/navy node styling (matches hier_tree.py's circle+label
convention); labels are flipped upright past the 180° mark using the
standard radial-dendrogram label-rotation technique so text on the left
half of the circle isn't rendered upside down.
"""
from __future__ import annotations
from app.agents.d3.registry import D3Template, register
from app.agents.d3.templates._hierarchy import HierNode, HierNodeL2, HierarchyData


_HTML = """<!-- Adapted from d3-graph-gallery.com (Yan Holtz) — https://d3-graph-gallery.com/graph/dendrogram_radial_basic.html -->
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<script src="https://d3js.org/d3.v7.min.js"></script>
<style>
  html, body { margin: 0; padding: 0; width: 100vw; height: 100vh; background: #FAF7F2; color: #1A3557; font-family: Georgia, 'Libre Caslon Text', serif; overflow: hidden; }
  #my_dataviz { width: 100vw; height: 100vh; }
  .chart-title { fill: #1A3557; font-size: 18px; text-anchor: middle; }
  .link { fill: none; stroke: #4A7FB5; stroke-opacity: 0.6; }
  .node-label { fill: #1A3557; font-size: 10px; }
</style>
</head>
<body>
<div id="my_dataviz"></div>
<script>

const data = __DATA__;

const width = 960,
    height = 600,
    radius = Math.min(width, height) / 2 - 60;

const svg = d3.select("#my_dataviz")
  .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("preserveAspectRatio", "xMidYMid meet")
    .style("width", "100%")
    .style("height", "100%");

svg.append("text")
  .attr("class", "chart-title")
  .attr("x", width / 2)
  .attr("y", 25)
  .text(data.title);

const g = svg.append("g")
  .attr("transform", `translate(${width / 2},${height / 2 + 15})`);

const root = d3.hierarchy(data.root);

const cluster = d3.cluster()
  .size([360, radius]);
cluster(root);

const linkGenerator = d3.linkRadial()
  .angle(d => d.x / 180 * Math.PI)
  .radius(d => d.y);

g.selectAll(".link")
  .data(root.links())
  .join("path")
    .attr("class", "link")
    .attr("d", linkGenerator);

const node = g.selectAll(".node")
  .data(root.descendants())
  .join("g")
    .attr("class", "node")
    .attr("transform", d => `rotate(${d.x - 90}) translate(${d.y},0)`);

node.append("circle")
  .attr("r", 5)
  .style("fill", "#7FA9D6")
  .attr("stroke", "#1A3557")
  .style("stroke-width", 1.5);

node.append("text")
  .attr("class", "node-label")
  .attr("dy", "0.31em")
  .attr("x", d => d.x < 180 ? 8 : -8)
  .attr("text-anchor", d => d.x < 180 ? "start" : "end")
  .attr("transform", d => d.x >= 180 ? "rotate(180)" : null)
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
        id="flow_radial_cluster",
        family="flow",
        title="Radial cluster",
        when_to_use="Show a branching hierarchy radially outward from a center, useful when a horizontal tree would run too wide.",
        data_requirements="A single root node with nested named children (any depth).",
        schema=HierarchyData,
        html_template=_HTML,
        golden_sample=golden_sample,
    )
)
