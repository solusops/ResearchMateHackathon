"""Chord diagram template — network family.

Adapted from d3-graph-gallery.com (Yan Holtz) —
https://d3-graph-gallery.com/graph/chord_basic.html (d3 v6 version:
d3.chord() + d3.ribbon() over a hardcoded 4x4 flow matrix). The fetched
source hardcodes its matrix inline; here the NxN matrix is instead built
dynamically in JS from the injected GraphData — data.nodes' order fixes
the matrix indices, and each GraphLink's source/target ids are looked up
against that order to accumulate weighted (symmetric) entries. Arcs and
node labels are additionally colored/keyed by each node's `group`.
"""
from __future__ import annotations
from app.agents.d3.registry import D3Template, register
from app.agents.d3.templates._graph import GraphData, GraphNode, GraphLink


_HTML = """<!-- Adapted from d3-graph-gallery.com (Yan Holtz) — https://d3-graph-gallery.com/graph/chord_basic.html -->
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
  .ribbon { stroke: #1A3557; stroke-width: 0.5px; }
</style>
</head>
<body>
<div id="my_dataviz"></div>
<script>

const data = __DATA__;

const width = 960, height = 600;
const outerRadius = Math.min(width, height) * 0.5 - 90;
const innerRadius = outerRadius - 15;

const rootSvg = d3.select("#my_dataviz")
  .append("svg")
    .attr("viewBox", `0 0 ${width} ${height}`)
    .attr("preserveAspectRatio", "xMidYMid meet")
    .style("width", "100%")
    .style("height", "100%");

rootSvg.append("text")
  .attr("class", "chart-title")
  .attr("x", width / 2)
  .attr("y", 30)
  .text(data.title);

const g = rootSvg.append("g")
  .attr("transform", `translate(${width / 2},${height / 2 + 10})`);

const ids = data.nodes.map(d => d.id);
const index = new Map(ids.map((id, i) => [id, i]));
const n = ids.length;
const matrix = Array.from({length: n}, () => new Array(n).fill(0));
data.links.forEach(link => {
  const i = index.get(link.source);
  const j = index.get(link.target);
  if (i === undefined || j === undefined) return;
  matrix[i][j] += link.value;
  matrix[j][i] += link.value;
});

const groups = Array.from(new Set(data.nodes.map(d => d.group)));
const color = d3.scaleOrdinal(groups, ["#4A7FB5", "#B5764A", "#6FA37A", "#A05A9C", "#C2A03C"]);

const chordData = d3.chord()
    .padAngle(0.05)
    .sortSubgroups(d3.descending)
  (matrix);

const arcGen = d3.arc().innerRadius(innerRadius).outerRadius(outerRadius);
const ribbonGen = d3.ribbon().radius(innerRadius);

g.datum(chordData)
  .append("g")
  .selectAll("g")
  .data(d => d.groups)
  .join("g")
  .append("path")
    .style("fill", d => color(data.nodes[d.index].group))
    .style("stroke", "#1A3557")
    .attr("d", arcGen);

g.datum(chordData)
  .append("g")
  .selectAll("path")
  .data(d => d)
  .join("path")
    .attr("class", "ribbon")
    .attr("d", ribbonGen)
    .style("fill", d => color(data.nodes[d.source.index].group))
    .style("fill-opacity", 0.75);

g.datum(chordData)
  .append("g")
  .selectAll("text")
  .data(d => d.groups)
  .join("text")
    .attr("class", "node-label")
    .each(d => { d.angle = (d.startAngle + d.endAngle) / 2; })
    .attr("dy", ".35em")
    .attr("transform", d => `rotate(${(d.angle * 180 / Math.PI) - 90}) translate(${outerRadius + 8})${d.angle > Math.PI ? " rotate(180)" : ""}`)
    .style("text-anchor", d => d.angle > Math.PI ? "end" : "start")
    .text(d => data.nodes[d.index].id);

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
        id="network_chord",
        family="network",
        title="Chord diagram",
        when_to_use="Show weighted flows/relationships between a small set of named entities as ribbons around a circle.",
        data_requirements="A list of nodes (id, optional group) and weighted links (source id, target id, value).",
        schema=GraphData,
        html_template=_HTML,
        golden_sample=golden_sample,
    )
)
