export type AttentionBranchId = "unmasked" | "causal"

export interface EvidenceBox {
  page: number
  x: number
  y: number
  w: number
  h: number
}

export interface EvidenceSource {
  source_id: string
  origin: "selection" | "project" | "web" | "builtin" | "database"
  title: string
  url: string
  document_id: string
  page_number: number
  anchor: string
  excerpt: string
  boxes: EvidenceBox[]
  authority: "explicit" | "project" | "primary" | "official" | "secondary" | "canonical" | "curated" | "unknown"
}

export interface EvidenceClaim {
  claim_id: string
  text: string
  claim_type: "source_fact" | "derived_fact" | "standard_definition" | "illustrative_choice" | "missing_fact"
  support_level: "direct" | "derived" | "canonical" | "illustrative" | "missing"
  source_ids: string[]
}

export interface TensorInput {
  tensor_id: string
  label: string
  values: number[][]
}

export interface TensorOperation {
  operation_id: string
  op: string
  inputs: string[]
  output: string
  dimension: number
}

export interface NumericAssertion {
  assertion_id: string
  kind: string
  tensor_id: string
  tolerance: number
  passed: boolean
  detail: string
}

export interface PanelSpec {
  panel_id: string
  panel_type: string
  title: string
  bindings: string[]
  claim_ids: string[]
  order: number
}

export interface TimelineStep {
  step_id: string
  label: string
  explanation: string
  operation_ids: string[]
  active_panel_ids: string[]
  claim_ids: string[]
}

export interface VisualLessonSpec {
  version: "1.0"
  compiler_version: string
  capability: "attention"
  project_id: string
  prompt: string
  title: string
  interpretation: string
  answer_markdown?: string
  requested_variant: string
  lesson_variant: "standard_self_attention" | "causal_self_attention" | "generic_fallback"
  variant_notice: string
  tokens: string[]
  assumptions: string[]
  evidence_sources: EvidenceSource[]
  evidence_claims: EvidenceClaim[]
  inputs: TensorInput[]
  operations: TensorOperation[]
  assertions: NumericAssertion[]
  panels: PanelSpec[]
  timeline: TimelineStep[]
  seed: number
  created_at: number
}

export interface CompiledBranch {
  branch_id: AttentionBranchId
  tensors: Record<string, number[][]>
  assertions: NumericAssertion[]
}

export interface CompiledLesson {
  branches: CompiledBranch[]
  assertions_passed: boolean
}

export interface AttentionLessonPayload {
  capability: "attention"
  spec: VisualLessonSpec
  compiled: CompiledLesson
  warnings: string[]
}

export interface ProteinIdentity {
  requested_label: string
  protein_name: string
  gene_name: string
  organism: string
  taxonomy_id: number
  uniprot_accession: string
  synonyms: string[]
  source_ids: string[]
}

export interface ProteinChain {
  chain_id: string
  auth_chain_id: string
  entity_id: string
  description: string
  sequence_length: number
  uniprot_accession: string
}

export interface ProteinLigand {
  comp_id: string
  name: string
  chain_id: string
  instance_count: number
}

export interface ProteinFeatureSelector {
  chain_id: string
  auth_chain_id: string
  numbering: "label" | "author" | "uniprot" | "component"
  start: number
  end: number
  comp_id: string
}

export interface ProteinFeature {
  feature_id: string
  kind: "chain" | "domain" | "ligand" | "binding_site" | "residue" | "mutation"
  label: string
  selector: ProteinFeatureSelector
  color: string
  claim_ids: string[]
  mapping_note: string
}

export interface ProteinStructure {
  source: "pdb" | "alphafold"
  structure_id: string
  pdb_id: string
  assembly_id: string
  coordinate_asset_id: string
  coordinate_sha256: string
  coordinate_format: "bcif" | "cif"
  source_url: string
  experimental_method: string
  resolution_angstrom: number
  coverage_fraction: number
  confidence_mode: "none" | "plddt"
  chains: ProteinChain[]
  ligands: ProteinLigand[]
}

export interface ProteinViewSpec {
  representation: "cartoon" | "surface" | "ball_and_stick"
  color_scheme: "chain" | "secondary_structure" | "confidence"
  spin: boolean
  background: "cream" | "white" | "dark"
  visible_feature_ids: string[]
}

export interface ProteinLessonSpec {
  version: "1.0"
  capability: "protein"
  project_id: string
  prompt: string
  title: string
  interpretation: string
  answer_markdown?: string
  identity: ProteinIdentity
  structure: ProteinStructure
  features: ProteinFeature[]
  view: ProteinViewSpec
  assumptions: string[]
  evidence_sources: EvidenceSource[]
  evidence_claims: EvidenceClaim[]
  timeline: TimelineStep[]
  created_at: number
}

export interface ProteinLessonPayload {
  capability: "protein"
  spec: ProteinLessonSpec
  warnings: string[]
}

export interface ProteinResolutionCandidate {
  candidate_id: string
  protein_name: string
  gene_name: string
  organism: string
  uniprot_accession: string
  structure_source: "pdb" | "alphafold" | "unknown"
  structure_id: string
  reason: string
  source_url: string
}

export interface ProteinResolutionPayload {
  resolution_token: string
  prompt: string
  candidates: ProteinResolutionCandidate[]
  expires_in_seconds: number
}

export type NucleicFormId = "a_dna" | "b_dna" | "z_dna" | "rna"

export interface NucleicFormParameters {
  form: NucleicFormId
  handedness: "right" | "left"
  bases_per_turn: number
  rise_angstrom: number
  radius_angstrom: number
  strand_offset_degrees: number
}

export interface NucleicFeature {
  feature_id: string
  kind: "backbone" | "base" | "base_pair" | "hydrogen_bond" | "direction" | "major_groove" | "minor_groove" | "sugar" | "phosphate" | "chain"
  label: string
  color: string
  claim_ids: string[]
  chain_id: string
  start: number
  end: number
  comp_id: string
}

export interface NucleicStructure {
  pdb_id: string
  assembly_id: string
  title: string
  coordinate_asset_id: string
  coordinate_sha256: string
  coordinate_format: "bcif" | "cif"
  source_url: string
  experimental_method: string
  resolution_angstrom: number
  polymer_types: string[]
  chains: ProteinChain[]
}

export interface NucleicComposition {
  primary_view: "helix_3d" | "molecule_3d" | "chemistry" | "comparison" | "structure"
  visible_feature_ids: string[]
  caption: string
  comparison_items: Array<"dna" | "rna" | "a_dna" | "b_dna" | "z_dna">
}

export interface NucleobaseAtom {
  atom_id: number
  element: "H" | "C" | "N" | "O" | "P" | "S"
  x: number
  y: number
  z: number
}

export interface NucleobaseBond {
  atom_a: number
  atom_b: number
  order: number
}

export interface NucleobaseMolecule {
  name: "adenine" | "cytosine" | "guanine" | "thymine" | "uracil"
  symbol: "A" | "C" | "G" | "T" | "U"
  molecular_formula: string
  pubchem_cid: number
  source_url: string
  atoms: NucleobaseAtom[]
  bonds: NucleobaseBond[]
}

export interface NucleicAcidSpec {
  version: "1.0"
  compiler_version: string
  capability: "nucleic_acid"
  project_id: string
  prompt: string
  answer_markdown?: string
  mode: "concept" | "sequence" | "comparison" | "structure"
  molecule: "dna" | "rna" | "dna_rna" | "dna_forms"
  sequence: string
  complement: string
  focus_base: "A" | "C" | "G" | "T" | "U" | null
  nucleobase_molecule: NucleobaseMolecule | null
  sequence_is_illustrative: boolean
  forms: NucleicFormParameters[]
  structure: NucleicStructure | null
  features: NucleicFeature[]
  composition: NucleicComposition
  assumptions: string[]
  evidence_sources: EvidenceSource[]
  evidence_claims: EvidenceClaim[]
  created_at: number
}

export interface NucleicPoint {
  index: number
  base: string
  complement: string
  strand_a: number[]
  strand_b: number[]
}

export interface CompiledNucleicForm {
  form: NucleicFormId
  points: NucleicPoint[]
}

export interface NucleicAcidPayload {
  capability: "nucleic_acid"
  spec: NucleicAcidSpec
  compiled: { forms: CompiledNucleicForm[]; assertions_passed: boolean }
  warnings: string[]
}

export interface MolecularResolutionCandidate {
  candidate_id: "protein" | "nucleic_acid" | "whole_assembly"
  label: string
  description: string
  pdb_id: string
}

export interface MolecularResolutionPayload {
  resolution_token: string
  prompt: string
  candidates: MolecularResolutionCandidate[]
  expires_in_seconds: number
}

export type ThermodynamicProcessId = "isothermal" | "adiabatic" | "isobaric" | "isochoric"

export interface ThermodynamicInputs {
  moles: number
  initial_pressure_pa: number
  initial_temperature_k: number
  initial_volume_m3: number
  gamma: number
  gas_constant: number
}

export interface ThermodynamicSample {
  sample_index: number
  control_value: number
  pressure_pa: number
  volume_m3: number
  temperature_k: number
  heat_j: number
  work_by_j: number
  delta_internal_energy_j: number
}

export interface ThermodynamicProcessBranch {
  process_id: ThermodynamicProcessId
  label: string
  control_label: string
  invariant_latex: string
  equation_latex: string
  claim_ids: string[]
  samples: ThermodynamicSample[]
}

export interface ThermodynamicsSpec {
  version: "1.0"
  compiler_version: string
  capability: "thermodynamics"
  project_id: string
  prompt: string
  title: string
  answer_markdown?: string
  primary_process: ThermodynamicProcessId
  initial_sample_index: number
  inputs: ThermodynamicInputs
  process_ids: ThermodynamicProcessId[]
  assumptions: string[]
  evidence_sources: EvidenceSource[]
  evidence_claims: EvidenceClaim[]
  seed: number
  created_at: number
}

export interface ThermodynamicsPayload {
  capability: "thermodynamics"
  spec: ThermodynamicsSpec
  compiled: { branches: ThermodynamicProcessBranch[]; assertions_passed: boolean }
  warnings: string[]
}

export type DifferentialEquationFamily = "logistic" | "linear_first_order" | "damped_oscillator"
export type DifferentialEquationView = "trajectory" | "direction_field" | "phase_portrait"

export interface DifferentialEquationParameters {
  growth_rate: number
  carrying_capacity: number
  linear_coefficient: number
  forcing: number
  initial_value: number
  initial_velocity: number
  natural_frequency: number
  damping_ratio: number
}

export interface DifferentialEquationSample {
  sample_index: number
  t: number
  primary: number
  derivative: number
  secondary: number
}

export interface DirectionFieldPoint {
  t: number
  state: number
  slope: number
}

export interface DifferentialEquationFeature {
  feature_id: string
  label: string
  t: number
  value: number
  kind: "equilibrium" | "inflection" | "initial_state"
}

export interface DifferentialEquationSpec {
  version: "1.0"
  compiler_version: string
  capability: "differential_equation"
  project_id: string
  prompt: string
  title: string
  answer_markdown?: string
  family: DifferentialEquationFamily
  interpretation: string
  equation_latex: string
  parameters: DifferentialEquationParameters
  t_start: number
  t_end: number
  sample_count: number
  initial_sample_index: number
  enabled_views: DifferentialEquationView[]
  assumptions: string[]
  evidence_sources: EvidenceSource[]
  evidence_claims: EvidenceClaim[]
  created_at: number
}

export interface DifferentialEquationPayload {
  capability: "differential_equation"
  spec: DifferentialEquationSpec
  compiled: {
    samples: DifferentialEquationSample[]
    direction_field: DirectionFieldPoint[]
    features: DifferentialEquationFeature[]
    assertions_passed: boolean
  }
  warnings: string[]
}

export type GraphAlgorithmId = "bfs" | "dfs" | "dijkstra" | "astar"

export interface GraphNodeSpec { node_id: string; label: string; x: number; y: number }
export interface GraphEdgeSpec { edge_id: string; source: string; target: string; weight: number }
export interface GraphSearchStep {
  step_index: number
  current_node: string
  frontier: string[]
  visited: string[]
  distances: Record<string, number>
  parent_edge_ids: string[]
  active_edge_ids: string[]
  final_path: string[]
  description: string
}
export interface GraphSearchBranch {
  algorithm: GraphAlgorithmId
  start_node: string
  target_node: string
  found: boolean
  path: string[]
  path_cost: number
  steps: GraphSearchStep[]
}
export interface GraphAlgorithmSpec {
  version: "1.0"
  compiler_version: string
  capability: "graph_algorithm"
  project_id: string
  prompt: string
  title: string
  answer_markdown?: string
  directed: boolean
  nodes: GraphNodeSpec[]
  edges: GraphEdgeSpec[]
  primary_algorithm: GraphAlgorithmId
  initial_start_node: string
  initial_target_node: string
  graph_is_illustrative: boolean
  assumptions: string[]
  evidence_sources: EvidenceSource[]
  evidence_claims: EvidenceClaim[]
  created_at: number
}
export interface GraphAlgorithmPayload {
  capability: "graph_algorithm"
  spec: GraphAlgorithmSpec
  compiled: { branches: GraphSearchBranch[]; assertions_passed: boolean }
  warnings: string[]
}

export type ArrayAlgorithmId = "bubble_sort" | "insertion_sort" | "selection_sort" | "merge_sort" | "quick_sort" | "linear_search" | "binary_search"
export interface ArrayAlgorithmStep { step_index:number; values:number[]; compared_indices:number[]; active_indices:number[]; sorted_indices:number[]; pivot_index:number; found_index:number; range_start:number; range_end:number; operation:"initial"|"compare"|"swap"|"write"|"partition"|"found"|"complete"|"not_found"; description:string; comparisons:number; writes:number }
export interface ArrayAlgorithmBranch { algorithm:ArrayAlgorithmId; steps:ArrayAlgorithmStep[]; final_values:number[]; found_index:number; comparisons:number; writes:number }
export interface ArrayAlgorithmSpec { version:"1.0"; compiler_version:string; capability:"array_algorithm"; project_id:string; prompt:string; title:string; answer_markdown?:string; input_values:number[]; primary_algorithm:ArrayAlgorithmId; enabled_algorithms:ArrayAlgorithmId[]; search_target:number; has_search_target:boolean; input_is_illustrative:boolean; assumptions:string[]; evidence_sources:EvidenceSource[]; evidence_claims:EvidenceClaim[]; created_at:number }
export interface ArrayAlgorithmPayload { capability:"array_algorithm"; spec:ArrayAlgorithmSpec; compiled:{ branches:ArrayAlgorithmBranch[]; assertions_passed:boolean }; warnings:string[] }

export interface VisualizationClarificationCandidate { candidate_id:string; label:string; description:string }
export interface VisualizationClarificationPayload { resolution_token:string; prompt:string; question:string; reason:string; candidates:VisualizationClarificationCandidate[]; allow_free_text:boolean; expires_in_seconds:number }
export type VisualizationResolutionPayload = ProteinResolutionPayload | MolecularResolutionPayload | VisualizationClarificationPayload
export type RuntimeScalar = number | boolean | string
export type RecomputeClass = "presentation-only" | "derived-values" | "geometry-transform" | "chart-recompile" | "field-resample" | "remesh" | "full-composition"
export interface CompositionParameter { parameter_id:string; label:string; value_type:"scalar"|"integer"|"boolean"|"enum"; initial_value:RuntimeScalar; constraints:{minimum:number|null;maximum:number|null;exclusive_minimum:boolean;exclusive_maximum:boolean;allowed_values:string[]}; recompute:RecomputeClass; persistence:"ephemeral"|"session"|"lesson" }
export interface ExpressionInstruction { instruction_id:string; op:"constant"|"variable"|"negate"|"add"|"subtract"|"multiply"|"divide"|"power"|"sin"|"cos"|"tan"|"sqrt"|"abs"|"exp"|"log"|"min"|"max"; args:string[]; value:number|null; name:string }
export interface ExpressionProgram { version:"1.0"; instructions:ExpressionInstruction[]; result_id:string }
export interface DerivedValueSpec { value_id:string; label:string; program:ExpressionProgram; unit:string; display_precision:number }
export interface CompositionDataset { dataset_id:string; columns:string[]; rows:Array<Record<string,RuntimeScalar|null>> }
export interface DataTransformSpec {transform_id:string;kind:"filter"|"derive"|"aggregate"|"bin"|"normalize";input_field:string;output_field:string;operator:"eq"|"neq"|"gt"|"gte"|"lt"|"lte"|"add"|"subtract"|"multiply"|"divide"|"mean"|"sum"|"count"|"min"|"max"|"zscore"|"minmax";operand:RuntimeScalar|null;group_by:string[];bins:number}
export type ChartFamily = "line"|"scatter"|"area"|"bar"|"histogram"|"box"|"violin"|"heatmap"|"contour"|"error-band"|"force-graph"|"tree"|"sankey"|"hierarchy"|"chord"|"treemap"|"packed-circles"
export interface SemanticChartSpec { chart_id:string; family:ChartFamily; dataset_id:string; transforms:DataTransformSpec[]; encodings:Array<{channel:string;field:string;value_type:string}>; x_label:string; y_label:string; renderer_preference:"automatic"|"plotly"|"d3"|"svg"; interactions:string[] }
export interface GeometryPresentation { color:string; opacity_parameter_id:string; wireframe_parameter_id:string; show_axes_parameter_id:string; show_grid:boolean; show_bounding_box:boolean }
export interface RegisteredGeometrySpec { kind:"registered"; operator:"sphere"|"ellipsoid"|"prolate_spheroid"|"torus"|"mobius_strip"; parameter_bindings:Record<string,string>; presentation:GeometryPresentation }
export interface RegisteredTopologySpec {kind:"registered_topology";operator:"mobius_strip";parameter_bindings:Record<string,string>;presentation:GeometryPresentation}
export interface ParametricGeometrySpec { kind:"parametric_surface"; x_program:ExpressionProgram; y_program:ExpressionProgram; z_program:ExpressionProgram; u_domain:[number,number]; v_domain:[number,number]; u_segments:number; v_segments:number; presentation:GeometryPresentation }
export interface ImplicitGeometrySpec { kind:"implicit_surface"; expression:ExpressionProgram; iso_value_parameter_id:string; bounds:{x:[number,number];y:[number,number];z:[number,number]}; resolution:{preview:number;refined:number;high_quality:number}; interpolation:"linear";normal_method:"gradient"|"face-average";deduplicate_vertices:boolean;presentation:GeometryPresentation }
export interface VectorFieldGeometrySpec {kind:"vector_field";x_program:ExpressionProgram;y_program:ExpressionProgram;z_program:ExpressionProgram;bounds:{x:[number,number];y:[number,number];z:[number,number]};samples_per_axis:number;presentation:GeometryPresentation}
export type CompositionGeometrySpec = RegisteredGeometrySpec|RegisteredTopologySpec|ParametricGeometrySpec|ImplicitGeometrySpec|VectorFieldGeometrySpec
export type CompositionPanel =
  | {panel_id:string;kind:"three_scene";geometry:CompositionGeometrySpec;bindings:string[];order:number}
  | {panel_id:string;kind:"chart";chart:SemanticChartSpec;bindings:string[];order:number}
  | {panel_id:string;kind:"diagram";diagram_type:"ellipse_cross_section"|"matrix"|"algorithm"|"annotated_axes"|"semantic";title:string;semantic?:{diagram_id:string;title:string;layout:"flow_horizontal"|"flow_vertical"|"recurrent_unrolled"|"cycle"|"layered";nodes:Array<{node_id:string;label:string;role:"input"|"state"|"process"|"decision"|"output"|"data"|"parameter"|"concept";group:string;emphasis:"primary"|"secondary"|"muted"}>;edges:Array<{source:string;target:string;label:string;direction:"forward"|"backward"|"bidirectional"|"none";style:"solid"|"dashed"|"feedback"}>;interactions:string[]};bindings:string[];order:number}
  | {panel_id:string;kind:"molecular";asset_id:string;coordinate_format:"cif"|"bcif";bindings:string[];order:number}
  | {panel_id:string;kind:"equation";equations:string[];bindings:string[];order:number}
  | {panel_id:string;kind:"annotation";text:string;bindings:string[];order:number}
export interface CompositionSpec { version:"1.0";schema_version:"1.0";compiler_version:string;operator_registry_version:string;capability:"composition";project_id:string;prompt:string;title:string;answer_markdown?:string;parameters:CompositionParameter[];derived_values:DerivedValueSpec[];datasets:CompositionDataset[];panels:CompositionPanel[];interactions:Array<{interaction_id:string;kind:string;source_panel_id:string;state_id:string;target_panel_ids:string[]}>;shared_state:Array<{state_id:string;value_type:string;initial_value:unknown}>;timeline:{timeline_id:string;interval_ms:number;loop:boolean;frames:Array<{frame_id:string;label:string;state_changes:Record<string,RuntimeScalar>}>}|null;assumptions:string[];provenance:{interpretation:string;operator_sources:string[];evidence_claim_ids:string[];research_used:boolean};assertions:Array<{assertion_id:string;kind:string;target_id:string;expected:number|null;tolerance:number}>;mathematical_properties:Array<{name:string;value:unknown;status:"registered"|"computed"|"inferred"|"unknown";method:string;caveat:string}>;request_intent?:{specificity:"exact"|"open"|"ambiguous";interpretation:string;requested_views:string[];hard_requirements:string[];requested_interactions:string[]}|null;requirement_coverage?:Array<{requirement:string;status:"satisfied"|"unsupported"|"conflicting";panel_ids:string[];explanation:string}>;created_at:number }
export interface RuntimeCheckpoint { composition_id:string;checkpoint_revision:number;parameter_revision:number;parameter_values:Record<string,RuntimeScalar>;compiler_versions:Record<string,string> }
export interface CompositionPayload { capability:"composition";spec:CompositionSpec;checkpoint:RuntimeCheckpoint|null;warnings:string[] }

export type VisualLessonPayload = AttentionLessonPayload | ProteinLessonPayload | NucleicAcidPayload | ThermodynamicsPayload | DifferentialEquationPayload | GraphAlgorithmPayload | ArrayAlgorithmPayload | CompositionPayload
