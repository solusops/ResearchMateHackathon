from __future__ import annotations

from app.schemas.visual_lesson import (
    ArrayAlgorithmSpec,
    CompiledArrayAlgorithm,
    CompiledDifferentialEquation,
    CompiledThermodynamics,
    DifferentialEquationSpec,
    CompiledGraphAlgorithm,
    GraphAlgorithmSpec,
    NucleicAcidSpec,
    ProteinLessonSpec,
    ThermodynamicsSpec,
    VisualLessonSpec,
)


BASE_ROLES = {
    "A": ("adenine", "thymine", "two"),
    "C": ("cytosine", "guanine", "three"),
    "G": ("guanine", "cytosine", "three"),
    "T": ("thymine", "adenine", "two"),
    "U": ("uracil", "adenine", "two"),
}


class VisualAnswerComposer:
    @staticmethod
    def attention(spec: VisualLessonSpec) -> str:
        variant = "causal self-attention" if spec.lesson_variant == "causal_self_attention" else "scaled dot-product self-attention"
        notice = f"\n\n**Scope notice:** {spec.variant_notice}" if spec.variant_notice else ""
        return (
            f"This visualization shows **{variant}**: each token is projected into query, key, and value vectors. "
            "Query–key dot products are scaled by $\\sqrt{d_k}$, normalized row-wise with softmax, and then used to combine the value vectors.\n\n"
            f"{spec.interpretation} The displayed tensors are illustrative values computed and checked by Research Mate; they are not weights extracted from a trained model."
            f"{notice}"
        )

    @staticmethod
    def protein(spec: ProteinLessonSpec) -> str:
        structure = spec.structure
        provenance = (
            f"experimental PDB structure **{structure.pdb_id or structure.structure_id}**"
            if structure.source == "pdb"
            else f"predicted AlphaFold structure **{structure.structure_id}**"
        )
        method = f" The reported method is {structure.experimental_method}." if structure.experimental_method else ""
        feature_text = ""
        if spec.features:
            feature_text = " Verified selectable features include " + ", ".join(feature.label for feature in spec.features[:5]) + "."
        return (
            f"The resolved target is **{spec.identity.protein_name}**"
            f"{f' ({spec.identity.gene_name})' if spec.identity.gene_name else ''}"
            f"{f' from {spec.identity.organism}' if spec.identity.organism else ''}. The viewer loads the {provenance}.{method}{feature_text}\n\n"
            f"{spec.interpretation} Cartoon, surface, and atom representations change how the same cached coordinates are displayed; they do not change the underlying structure."
        )

    @staticmethod
    def nucleic(spec: NucleicAcidSpec) -> str:
        if spec.focus_base and spec.focus_base in BASE_ROLES:
            name, partner, bonds = BASE_ROLES[spec.focus_base]
            molecule = spec.nucleobase_molecule
            source = (
                f"The 3D model uses the PubChem computed conformer and bond graph for CID {molecule.pubchem_cid}. "
                if molecule
                else "The chemistry panel is a schematic representation. "
            )
            nucleic_kind = "RNA" if spec.focus_base == "U" else "DNA"
            return (
                f"**{name.title()}** is one of the information-carrying bases in {nucleic_kind}. "
                f"It pairs with {partner} through {bonds} hydrogen bonds, helping complementary strands preserve sequence information during copying.\n\n"
                f"{source}The isolated molecule view explains its atoms and connectivity; it does **not** by itself show base pairing, a nucleotide’s sugar–phosphate attachment, or its behavior inside a complete helix."
            )
        if spec.mode == "comparison":
            return (
                "This visualization compares the requested nucleic-acid forms at a synchronized scale. "
                "Use the aligned views to compare strand organization, handedness, and canonical geometry.\n\n"
                "The parametric helices communicate structural relationships; they are not atomistic coordinates. Exact molecular geometry requires a verified PDB structure."
            )
        if spec.structure:
            return (
                f"This is the archived molecular structure **PDB {spec.structure.pdb_id}**. "
                "The viewer uses the cached official coordinates and exposes only verified polymer chains and nucleotide selectors.\n\n"
                "Representation and coloring controls change the view, not the molecular coordinates."
            )
        return (
            "The visualization shows the requested nucleic-acid organization, including strand direction, backbone, bases, and pairing where applicable. "
            "Selecting a base opens its chemical view.\n\n"
            "The helix is deterministic illustrative geometry rather than an atomistic structure; any supplied sequence and complement are validated separately."
        )

    @staticmethod
    def thermodynamics(spec: ThermodynamicsSpec, compiled: CompiledThermodynamics) -> str:
        branch = next(branch for branch in compiled.branches if branch.process_id == spec.primary_process)
        state = branch.samples[spec.initial_sample_index]
        direction = "compression" if state.volume_m3 < spec.inputs.initial_volume_m3 else "expansion"
        if spec.primary_process == "isochoric":
            direction = "heating" if state.temperature_k > spec.inputs.initial_temperature_k else "cooling"
        process_meaning = {
            "isothermal": "Temperature remains constant; for an ideal gas, internal-energy change is zero and heat balances work.",
            "adiabatic": "No heat crosses the boundary, so work changes the gas temperature and internal energy.",
            "isobaric": "Pressure remains constant while changing volume produces boundary work.",
            "isochoric": "Volume remains constant, so boundary work is zero and heat changes internal energy.",
        }[spec.primary_process]
        return (
            f"This is a **{branch.label.lower()} {direction}** of {spec.inputs.moles:g} mol of an ideal gas. "
            f"{process_meaning}\n\n"
            f"At the selected state, $P={state.pressure_pa / 1000:.2f}\\,\\text{{kPa}}$, "
            f"$V={state.volume_m3 * 1000:.2f}\\,\\text{{L}}$, and $T={state.temperature_k:.1f}\\,\\text{{K}}$. "
            "The piston, P–V path, energy arrows, numerical state, and equation substitution all use the same precompiled sample. "
            "Gas particles are qualitative cues, not a molecular-dynamics simulation."
        )

    @staticmethod
    def differential_equation(spec: DifferentialEquationSpec, compiled: CompiledDifferentialEquation) -> str:
        initial = compiled.samples[0]
        final = compiled.samples[-1]
        if spec.family == "logistic":
            model = "logistic growth"
            behavior = (
                f"The solution moves from $y(0)={initial.primary:.3g}$ toward the carrying capacity "
                f"$K={spec.parameters.carrying_capacity:.3g}$; its displayed endpoint is $y({final.t:.3g})={final.primary:.3g}$."
            )
        elif spec.family == "damped_oscillator":
            model = "a damped harmonic oscillator"
            behavior = (
                f"The displacement and velocity begin at $x(0)={initial.primary:.3g}$ and $v(0)={initial.secondary:.3g}$. "
                "The time trace and phase portrait are two views of the same RK4-compiled trajectory."
            )
        else:
            model = "the linear first-order equation $y'=ay+b$"
            behavior = f"The solution begins at $y(0)={initial.primary:.3g}$ and reaches $y({final.t:.3g})={final.primary:.3g}$ over the displayed interval."
        return (
            f"I interpreted your request as **{model}**: {spec.interpretation}\n\n"
            f"{behavior} Zoom, pan, inspect points, scrub time, or switch mathematical views without changing the compiled solution. "
            "If this is not the model you intended, describe the equation or corrected parameter values in your next visualization request."
        )

    @staticmethod
    def graph_algorithm(spec: GraphAlgorithmSpec, compiled: CompiledGraphAlgorithm) -> str:
        branch = next(branch for branch in compiled.branches if branch.algorithm == spec.primary_algorithm and branch.start_node == spec.initial_start_node and branch.target_node == spec.initial_target_node)
        names = {"bfs": "breadth-first search", "dfs": "depth-first search", "dijkstra": "Dijkstra's algorithm", "astar": "A* search"}
        result = (
            f"The resulting path is **{' → '.join(branch.path)}** with displayed edge cost **{branch.path_cost:g}**."
            if branch.found else "No path connects the selected endpoints."
        )
        graph_source = "the included sample weighted graph" if spec.graph_is_illustrative else "the edge list in your request"
        return (
            f"I interpreted your request as **{names[spec.primary_algorithm]}** from **{spec.initial_start_node}** to **{spec.initial_target_node}** over {graph_source}. "
            f"{result}\n\n"
            "The animation exposes the frontier, visited set, parent edges, tentative distances, and final path at each compiled step. "
            "Choose another algorithm or click new start and target nodes to compare searches on exactly the same graph."
        )

    @staticmethod
    def array_algorithm(spec: ArrayAlgorithmSpec, compiled: CompiledArrayAlgorithm) -> str:
        branch = next(branch for branch in compiled.branches if branch.algorithm == spec.primary_algorithm)
        labels = {"bubble_sort": "bubble sort", "insertion_sort": "insertion sort", "selection_sort": "selection sort", "merge_sort": "merge sort", "quick_sort": "quicksort", "linear_search": "linear search", "binary_search": "binary search"}
        if spec.has_search_target:
            result = f"The target **{spec.search_target:g}** is at index **{branch.found_index}**." if branch.found_index >= 0 else f"The target **{spec.search_target:g}** is not present."
        else:
            result = "The final order is **[" + ", ".join(f"{value:g}" for value in branch.final_values) + "]**."
        source = "an illustrative input array" if spec.input_is_illustrative else "the array supplied in your request"
        return f"I interpreted your request as **{labels[spec.primary_algorithm]}** over {source}. {result}\n\nThe visualization replays every comparison and write from a deterministic trace. Switch algorithms to compare their behavior on exactly the same input."
