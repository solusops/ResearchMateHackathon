"""Shared schema for the hierarchy-family D3 templates
(tree, treemap, sunburst, icicle, circle_pack).

Not registered itself — imported by each hierarchy template module.

Bounded-depth, NOT truly self-referential: Cerebras's strict json_schema mode
rejects $ref entirely (CerebrasClient._build_schema inlines every $ref into a
fully self-contained schema), which makes an unbounded self-referencing type
(children: List["HierNode"]) fundamentally impossible to represent -- inlining
a genuine self-reference recurses forever (confirmed: RecursionError). So this
is 4 distinct, strictly-shallower classes chained together instead of one
recursive one. 4 levels (root -> L2 -> L3 -> leaf) is comfortably more depth
than any hierarchy template's golden_sample uses (2 levels) and more than a
student-facing chart should realistically go anyway -- deeper than 3-4 levels
stops being readable as a sunburst/treemap/icicle regardless of schema limits.
"""
from __future__ import annotations
from typing import List, Optional
from pydantic import BaseModel


class HierLeaf(BaseModel):
    name: str
    value: Optional[float] = None


class HierNodeL3(BaseModel):
    name: str
    value: Optional[float] = None
    children: List[HierLeaf] = []


class HierNodeL2(BaseModel):
    name: str
    value: Optional[float] = None
    children: List[HierNodeL3] = []


class HierNode(BaseModel):
    name: str
    value: Optional[float] = None
    children: List[HierNodeL2] = []


class HierarchyData(BaseModel):
    title: str = ""
    root: HierNode
