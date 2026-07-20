"""Grouped bar chart template — fetch-and-adapt from d3-graph-gallery.com.

Adapted from d3-graph-gallery.com (Yan Holtz) —
https://d3-graph-gallery.com/graph/barplot_grouped_basicWide.html
"""
from __future__ import annotations
from pydantic import BaseModel
from app.agents.d3.registry import D3Template, register


class GroupDatum(BaseModel):
    name: str
    values: dict[str, float]


class GroupedBarData(BaseModel):
    title: str = ""
    x_label: str = ""
    y_label: str = ""
    groups: list[str]
    data: list[GroupDatum]


_HTML = """<!-- Adapted from d3-graph-gallery.com (Yan Holtz) — https://d3-graph-gallery.com/graph/barplot_grouped_basicWide.html -->
<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<script src="https://d3js.org/d3.v7.min.js"></script>
<style>
  html, body { margin: 0; padding: 0; width: 100vw; height: 100vh; background: #FAF7F2; color: #1A3557; font-family: Georgia, 'Libre Caslon Text', serif; overflow: hidden; }
  #my_dataviz { width: 100vw; height: 100vh; }
  .axis text { fill: #1A3557; font-size: 12px; }
  .axis path, .axis line { stroke: #1A3557; }
  .chart-title { fill: #1A3557; font-size: 18px; text-anchor: middle; }
  .axis-label { fill: #1A3557; font-size: 13px; text-anchor: middle; }
</style>
</head>
<body>
<div id="my_dataviz"></div>
<script>

const data = __DATA__;

// set the dimensions and margins of the graph
const margin = {top: 50, right: 30, bottom: 80, left: 60},
    width = 960 - margin.left - margin.right,
    height = 600 - margin.top - margin.bottom;

// append the svg object to the body of the page
const svg = d3.select("#my_dataviz")
  .append("svg")
    .attr("viewBox", `0 0 ${width + margin.left + margin.right} ${height + margin.top + margin.bottom}`)
    .attr("preserveAspectRatio", "xMidYMid meet")
    .style("width", "100%")
    .style("height", "100%")
  .append("g")
    .attr("transform", `translate(${margin.left},${margin.top})`);

// Chart title
svg.append("text")
  .attr("class", "chart-title")
  .attr("x", width / 2)
  .attr("y", -20)
  .text(data.title);

// List of subgroups = the "groups" field (e.g. years)
const subgroups = data.groups;

// List of categories = one per GroupDatum
const categories = data.data.map(d => d.name);

// X axis: one band per category
const x = d3.scaleBand()
  .domain(categories)
  .range([0, width])
  .padding(0.2);
svg.append("g")
  .attr("class", "axis")
  .attr("transform", `translate(0, ${height})`)
  .call(d3.axisBottom(x).tickSizeOuter(0))
  .selectAll("text")
    .attr("transform", "translate(-10,0)rotate(-45)")
    .style("text-anchor", "end");

svg.append("text")
  .attr("class", "axis-label")
  .attr("x", width / 2)
  .attr("y", height + margin.bottom - 10)
  .text(data.x_label);

// Y axis
const y = d3.scaleLinear()
  .domain([0, d3.max(data.data, d => d3.max(subgroups, k => d.values[k] || 0))])
  .range([ height, 0 ]);
svg.append("g")
  .attr("class", "axis")
  .call(d3.axisLeft(y));

svg.append("text")
  .attr("class", "axis-label")
  .attr("transform", "rotate(-90)")
  .attr("x", -height / 2)
  .attr("y", -45)
  .text(data.y_label);

// Another scale for subgroup position within each category band
const xSubgroup = d3.scaleBand()
  .domain(subgroups)
  .range([0, x.bandwidth()])
  .padding(0.05);

// color palette = one color per subgroup
const color = d3.scaleOrdinal()
  .domain(subgroups)
  .range(['#4A7FB5', '#7FA9D6', '#3D6690', '#A7C6E8', '#2C4A66']);

// Show the bars
svg.append("g")
  .selectAll("g")
  .data(data.data)
  .join("g")
    .attr("transform", d => `translate(${x(d.name)}, 0)`)
  .selectAll("rect")
  .data(d => subgroups.map(key => ({key: key, value: d.values[key] || 0})))
  .join("rect")
    .attr("x", d => xSubgroup(d.key))
    .attr("y", d => y(d.value))
    .attr("width", xSubgroup.bandwidth())
    .attr("height", d => height - y(d.value))
    .attr("fill", d => color(d.key));

</script>
</body>
</html>
"""

golden_sample = GroupedBarData(
    title="Demo",
    x_label="Product",
    y_label="Revenue",
    groups=["2020", "2021"],
    data=[
        GroupDatum(name="Product A", values={"2020": 10, "2021": 15}),
        GroupDatum(name="Product B", values={"2020": 8, "2021": 12}),
    ],
)

register(
    D3Template(
        id="grouped_bar",
        family="chart",
        title="Grouped bar chart",
        when_to_use="Compare several numeric series side-by-side across named categories.",
        data_requirements="Named categories, each with a value per group/series.",
        schema=GroupedBarData,
        html_template=_HTML,
        golden_sample=golden_sample,
    )
)
