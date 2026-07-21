from __future__ import annotations

from pydantic import BaseModel, Field

from app.agents.d3.registry import D3Template, register


class DonutSlice(BaseModel):
    label: str
    value: float = Field(ge=0)


class DonutChartData(BaseModel):
    title: str = ""
    metric_label: str = "Value"
    data: list[DonutSlice] = Field(min_length=2, max_length=16)


_HTML = """<!DOCTYPE html><html><head><meta charset="utf-8"><script src="https://d3js.org/d3.v7.min.js"></script><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#FAF7F2;color:#1A3557;font-family:Inter,system-ui,sans-serif}*{box-sizing:border-box}#root{height:100%;position:relative}.title{position:absolute;left:24px;top:18px;font:700 20px Georgia,'Libre Caslon Text',serif}svg{width:100%;height:100%}.slice{stroke:#FAF7F2;stroke-width:4;cursor:pointer}.slice:hover{opacity:.78}.center{text-anchor:middle;fill:#1A3557}.metric{font-size:13px}.total{font-size:28px;font-weight:750}.legend{position:absolute;right:24px;top:75px;width:230px;display:grid;gap:9px;font-size:12px}.item{display:grid;grid-template-columns:10px 1fr auto;gap:7px;align-items:center}.dot{width:10px;height:10px;border-radius:50%}.tip{position:absolute;opacity:0;pointer-events:none;background:white;border:1px solid #CBD7E2;border-radius:8px;padding:8px 10px;box-shadow:0 8px 24px #1A355722;font-size:12px}
</style></head><body><div id="root"><div class="title"></div><div class="legend"></div><div class="tip"></div></div><script>
const spec=__DATA__,root=d3.select('#root'),W=960,H=600,cx=355,cy=315,total=d3.sum(spec.data,d=>d.value),colors=['#1A3557','#D77932','#4A8C74','#8A5C9B','#D2A84A','#4A7FB5','#B95555','#6F879D','#A87652','#617A45'],color=d3.scaleOrdinal().domain(spec.data.map(d=>d.label)).range(colors);root.select('.title').text(spec.title);const svg=root.append('svg').attr('viewBox',`0 0 ${W} ${H}`),g=svg.append('g').attr('transform',`translate(${cx},${cy})`),arc=d3.arc().innerRadius(125).outerRadius(220).cornerRadius(3),pie=d3.pie().sort(null).value(d=>d.value),tip=root.select('.tip');g.selectAll('path').data(pie(spec.data)).join('path').attr('class','slice').attr('d',arc).attr('fill',d=>color(d.data.label)).on('mousemove',(e,d)=>tip.style('opacity',1).style('left',`${e.offsetX+14}px`).style('top',`${e.offsetY-8}px`).html(`<strong>${d.data.label}</strong><br>${d3.format(',.4~g')(d.data.value)} · ${d3.format('.1%')(d.data.value/total)}`)).on('mouseleave',()=>tip.style('opacity',0));g.append('text').attr('class','center total').attr('y',-4).text(d3.format(',.4~g')(total));g.append('text').attr('class','center metric').attr('y',22).text(spec.metric_label);root.select('.legend').selectAll('div').data(spec.data).join('div').attr('class','item').html(d=>`<i class="dot" style="background:${color(d.label)}"></i><span>${d.label}</span><strong>${d3.format('.1%')(d.value/total)}</strong>`);
</script></body></html>"""


register(D3Template(id="donut_chart", family="chart", title="Donut chart", when_to_use="Show part-to-whole proportions with a compact total and legend.", data_requirements="Two to sixteen named non-negative values for one metric.", schema=DonutChartData, html_template=_HTML, golden_sample=DonutChartData(title="Share by model", metric_label="Total", data=[DonutSlice(label="A", value=42), DonutSlice(label="B", value=31), DonutSlice(label="C", value=27)])))
