"""Sankey diagram template — flow family.

Node/link data-wiring and drawing mechanism adapted from d3-graph-gallery.com
(Yan Holtz) — https://d3-graph-gallery.com/graph/sankey_basic.html. That page
uses D3 v3's `d3.sankey()` core plugin: `sankey.nodes(graph.nodes).links(
graph.links).layout(1)`, a `sankey.link()` path generator, and node rects
sized `width=sankey.nodeWidth()` / `height=d.dy`. That plugin was removed
from D3 core after v3 and lives on as the separate `d3-sankey` npm package
with a modern, v7-compatible API (`d3.sankeyLinkHorizontal()` path
generator, `node.x0/x1/y0/y1` instead of `d.dy`, an immutable
`sankey({nodes, links})` call instead of mutating `.layout(1)`, `.extent()`
instead of `.size()`); translated 1:1 here, the same v3->v7 translation
already done for hier_sunburst.py/hier_circle_pack.py from their own
strongriley sources. The gallery source's `nodePadding(290)` (tuned for its
own tall demo canvas) is reduced to `10` for this app's fixed 960x600
canvas. Node/link data is wired from this app's shared `GraphData` schema
(`_graph.py`) instead of the fetched source's example data file; nodes are
additionally colored by `group` via an ordinal scale (same pattern as
network_force_graph.py).
"""
from __future__ import annotations
from app.agents.d3.registry import D3Template, register
from app.agents.d3.templates._graph import GraphData, GraphNode, GraphLink


_HTML = """<!-- Adapted from d3-graph-gallery.com (Yan Holtz) — https://d3-graph-gallery.com/graph/sankey_basic.html (d3 v3 sankey core plugin, translated to the modern d3-sankey v7-compatible API) -->
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<script src="https://d3js.org/d3.v7.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/d3-sankey@0.12/dist/d3-sankey.min.js"></script>
<style>
  html, body { margin: 0; padding: 0; width: 100vw; height: 100vh; background: #FAF7F2; color: #1A3557; font-family: Georgia, 'Libre Caslon Text', serif; overflow: hidden; }
  #my_dataviz { width: 100vw; height: 100vh; }
  .chart-title { fill: #1A3557; font-size: 18px; text-anchor: middle; }
  .sankey-node { stroke: #1A3557; stroke-width: 1px; }
  .sankey-link { fill: none; stroke: #1A3557; stroke-opacity: 0.25; }
  .node-label { fill: #1A3557; font-size: 11px; }
</style>
</head>
<body>
<div id="my_dataviz"></div>
<script>

const data = __DATA__;

const margin = {top: 50, right: 1, bottom: 1, left: 1},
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

const groups = Array.from(new Set(data.nodes.map(d => d.group)));
const color = d3.scaleOrdinal(groups, ["#4A7FB5", "#B5764A", "#6FA37A", "#A05A9C", "#C2A03C"]);

const sankey = d3.sankey()
  .nodeId(d => d.id)
  .nodeWidth(18)
  .nodePadding(10)
  .extent([[1, 1], [width - 1, height - 1]]);

const graph = sankey({
  nodes: data.nodes.map(d => Object.assign({}, d)),
  links: data.links.map(d => Object.assign({}, d)),
});

g.append("g")
  .selectAll("path")
  .data(graph.links)
  .join("path")
    .attr("class", "sankey-link")
    .attr("d", d3.sankeyLinkHorizontal())
    .attr("stroke-width", d => Math.max(1, d.width));

const node = g.append("g")
  .selectAll("rect")
  .data(graph.nodes)
  .join("rect")
    .attr("class", "sankey-node")
    .attr("x", d => d.x0)
    .attr("y", d => d.y0)
    .attr("height", d => d.y1 - d.y0)
    .attr("width", d => d.x1 - d.x0)
    .style("fill", d => color(d.group));

g.append("g")
  .selectAll("text")
  .data(graph.nodes)
  .join("text")
    .attr("class", "node-label")
    .attr("x", d => d.x0 < width / 2 ? d.x1 + 6 : d.x0 - 6)
    .attr("y", d => (d.y0 + d.y1) / 2)
    .attr("dy", "0.35em")
    .attr("text-anchor", d => d.x0 < width / 2 ? "start" : "end")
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
        GraphLink(source="A", target="C", value=3),
        GraphLink(source="B", target="C", value=2),
    ],
)

register(
    D3Template(
        id="flow_sankey",
        family="flow",
        title="Sankey diagram",
        when_to_use="Show how a quantity flows or splits between named stages (source nodes to target nodes, weighted by value).",
        data_requirements="A list of nodes (id, optional group) and directed weighted links (source id, target id, numeric value).",
        schema=GraphData,
        html_template=_HTML,
        golden_sample=golden_sample,
    )
)
