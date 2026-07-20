"""Arc diagram template — network family.

Adapted from d3-graph-gallery.com (Yan Holtz) —
https://d3-graph-gallery.com/graph/arc_basic.html (d3 v6 version: nodes
positioned along a single horizontal line via d3.scalePoint(), links drawn
as elliptical arcs above the line). The fetched source loads
data_network.json via d3.json() and looks link source/target ids up in an
`idToNode` map keyed by numeric id; here GraphLink.source/target are
already the node's own string `id`, so links can position directly against
the same scalePoint domain without an id-to-name lookup. Nodes are
additionally colored by `group`.
"""
from __future__ import annotations
from app.agents.d3.registry import D3Template, register
from app.agents.d3.templates._graph import GraphData, GraphNode, GraphLink


_HTML = """<!-- Adapted from d3-graph-gallery.com (Yan Holtz) — https://d3-graph-gallery.com/graph/arc_basic.html -->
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
  .node-label { fill: #1A3557; font-size: 11px; text-anchor: middle; }
</style>
</head>
<body>
<div id="my_dataviz"></div>
<script>

const data = __DATA__;

const margin = {top: 60, right: 40, bottom: 40, left: 40},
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
  .attr("y", -30)
  .text(data.title);

const groups = Array.from(new Set(data.nodes.map(d => d.group)));
const color = d3.scaleOrdinal(groups, ["#4A7FB5", "#B5764A", "#6FA37A", "#A05A9C", "#C2A03C"]);

const x = d3.scalePoint()
  .range([0, width])
  .domain(data.nodes.map(d => d.id))
  .padding(0.5);

svg.selectAll(".link")
  .data(data.links)
  .join("path")
    .attr("class", "link")
    .attr("stroke-width", d => Math.sqrt(d.value))
    .attr("d", d => {
      const start = x(d.source);
      const end = x(d.target);
      return ["M", start, height,
        "A", (start - end) / 2, ",", (start - end) / 2, 0, 0, ",",
        start < end ? 1 : 0, end, ",", height].join(" ");
    });

svg.selectAll(".node-circle")
  .data(data.nodes)
  .join("circle")
    .attr("class", "node-circle")
    .attr("cx", d => x(d.id))
    .attr("cy", height)
    .attr("r", 7)
    .style("fill", d => color(d.group))
    .style("stroke", "#1A3557");

svg.selectAll(".node-label")
  .data(data.nodes)
  .join("text")
    .attr("class", "node-label")
    .attr("x", d => x(d.id))
    .attr("y", height + 20)
    .text(d => d.id);

</script>
</body>
</html>
"""

golden_sample = GraphData(
    title="Demo",
    nodes=[
        GraphNode(id="A", group="x"),
        GraphNode(id="B", group="x"),
        GraphNode(id="C", group="y"),
    ],
    links=[
        GraphLink(source="A", target="B", value=2),
        GraphLink(source="B", target="C", value=1),
    ],
)

register(
    D3Template(
        id="network_arc_diagram",
        family="network",
        title="Arc diagram",
        when_to_use="Show connections between named entities laid out along a single line, when node order matters more than clustering.",
        data_requirements="A list of nodes (id, optional group) and links (source id, target id, optional weight).",
        schema=GraphData,
        html_template=_HTML,
        golden_sample=golden_sample,
    )
)
