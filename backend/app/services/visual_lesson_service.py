from __future__ import annotations

import asyncio
import inspect
import logging
import re
import secrets
import time
from collections.abc import Awaitable, Callable
from typing import Any, Literal

from app.schemas.composition import CheckpointUpdate, CompositionPayload, CompositionSpec, RuntimeCheckpoint
from app.agents.protein_lesson_agent import ProteinLessonAgent
from app.agents.nucleic_visual_agent import NucleicVisualAgent
from app.agents.net_research_agent import NetResearchAgent, SubQuery
from app.agents.visual_lesson_agent import VisualLessonAgent, VisualizationIntentDecision
from app.agents.wiki_agent import WikiAgent
from app.agents.d3.engine import D3Engine, D3MetricClarificationError
from app.schemas.visual_lesson import (
    ArrayAlgorithmPayload,
    ArrayAlgorithmSpec,
    DifferentialEquationPayload,
    DifferentialEquationSpec,
    GraphAlgorithmPayload,
    GraphAlgorithmSpec,
    EvidenceClaim,
    LessonPayload,
    MolecularResolutionCandidate,
    MolecularResolutionPayload,
    NucleicAcidPayload,
    NucleicAcidSpec,
    NucleicComposition,
    ProteinLessonPayload,
    ProteinLessonSpec,
    ProteinResolutionPayload,
    ProteinViewSpec,
    ThermodynamicsPayload,
    ThermodynamicsSpec,
    TimelineStep,
    VisualizationReadyPayload,
    VisualizationClarificationCandidate,
    VisualizationClarificationPayload,
    VisualizationRequest,
    VisualLessonPayload,
    VisualLessonSpec,
)
from app.services.agent_control import AgentControlService
from app.services.attention_compiler import AttentionCompiler
from app.services.composition_compiler import CompositionCompiler, CompositionValidator
from app.services.array_algorithm_compiler import ArrayAlgorithmCompiler
from app.services.array_algorithm_evidence import ArrayAlgorithmEvidenceResolver
from app.services.array_algorithm_validator import ArrayAlgorithmValidator
from app.services.differential_equation_compiler import DifferentialEquationCompiler
from app.services.differential_equation_evidence import DifferentialEquationEvidenceResolver
from app.services.differential_equation_validator import DifferentialEquationValidator
from app.services.graph_algorithm_compiler import GraphAlgorithmCompiler
from app.services.graph_algorithm_evidence import GraphAlgorithmEvidenceResolver
from app.services.graph_algorithm_validator import GraphAlgorithmValidator
from app.services.nucleic_compiler import NucleicCompiler
from app.services.nucleic_evidence import NucleicEvidenceResolver
from app.services.nucleic_resolver import NucleicResolutionError, NucleicResolver, PendingMolecularResolutions, PDB_RE
from app.services.nucleic_spec_validator import NucleicSpecValidator
from app.services.protein_evidence import ProteinEvidenceResolver
from app.services.protein_resolver import PendingProteinResolutions, ProteinResolutionError, ProteinResolver
from app.services.protein_spec_validator import ProteinSpecValidator
from app.services.project_activity import ProjectActivityService
from app.services.student_memory import StudentMemoryService
from app.services.thermodynamics_compiler import ThermodynamicsCompiler
from app.services.thermodynamics_evidence import ThermodynamicsEvidenceResolver
from app.services.thermodynamics_validator import ThermodynamicsValidator
from app.services.visual_answer import VisualAnswerComposer
from app.services.visual_evidence import VisualEvidenceResolver
from app.services.visual_lesson_store import VisualLessonStore


logger = logging.getLogger(__name__)
ProgressCallback = Callable[[str, str], Awaitable[None]]
NUCLEIC_PLANNER_DEADLINE_SECONDS = 12.0
_GENERIC_CHART_TERMS = (
    "plot", "chart", "graph", "compare", "comparison", "performance", "results",
    "difference", "differences", "distribution", "trend", "metric", "metrics",
    "numbers", "vs.", "versus", "table",
)

_D3_TRANSFORM_TERMS = (
    "chart", "graph", "plot", "table", "pie", "donut", "doughnut", "bar",
    "histogram", "scatter", "line", "area", "heatmap", "treemap", "sankey",
    "convert", "transform", "compare", "comparison",
)


def _requests_d3_transform(prompt: str) -> bool:
    lowered = prompt.lower()
    return any(re.search(rf"\b{re.escape(term)}\b", lowered) for term in _D3_TRANSFORM_TERMS)


class VisualLessonService:
    def __init__(
        self,
        *,
        agent: VisualLessonAgent | None = None,
        evidence: VisualEvidenceResolver | None = None,
        compiler: AttentionCompiler | None = None,
        store: VisualLessonStore | None = None,
        activity: ProjectActivityService | None = None,
        profile_loader: Callable[[str, str], Any] | None = None,
        protein_agent: ProteinLessonAgent | None = None,
        protein_evidence: ProteinEvidenceResolver | None = None,
        protein_resolver: ProteinResolver | None = None,
        nucleic_agent: NucleicVisualAgent | None = None,
        nucleic_evidence: NucleicEvidenceResolver | None = None,
        nucleic_resolver: NucleicResolver | None = None,
        thermodynamics_evidence: ThermodynamicsEvidenceResolver | None = None,
        differential_equation_evidence: DifferentialEquationEvidenceResolver | None = None,
        graph_algorithm_evidence: GraphAlgorithmEvidenceResolver | None = None,
        array_algorithm_evidence: ArrayAlgorithmEvidenceResolver | None = None,
    ) -> None:
        self.agent = agent or VisualLessonAgent()
        self.net_research_agent = NetResearchAgent()
        self.wiki_agent = WikiAgent()
        self.evidence = evidence or VisualEvidenceResolver()
        self.compiler = compiler or AttentionCompiler()
        self.store = store or VisualLessonStore()
        self.activity = activity or ProjectActivityService()
        self.profile_loader = profile_loader or self._load_profile_context
        self.protein_agent = protein_agent or ProteinLessonAgent()
        self.protein_evidence = protein_evidence or ProteinEvidenceResolver()
        self.protein_resolver = protein_resolver or ProteinResolver(self.store)
        self.protein_validator = ProteinSpecValidator(self.store)
        self.pending_proteins = PendingProteinResolutions()
        self.nucleic_agent = nucleic_agent or NucleicVisualAgent()
        self.nucleic_evidence = nucleic_evidence or NucleicEvidenceResolver()
        self.nucleic_resolver = nucleic_resolver or NucleicResolver(self.store)
        self.nucleic_compiler = NucleicCompiler()
        self.nucleic_validator = NucleicSpecValidator(self.store, self.nucleic_compiler)
        self.pending_molecules = PendingMolecularResolutions()
        self.thermodynamics_compiler = ThermodynamicsCompiler()
        self.thermodynamics_evidence = thermodynamics_evidence or ThermodynamicsEvidenceResolver()
        self.thermodynamics_validator = ThermodynamicsValidator(self.thermodynamics_compiler)
        self.differential_equation_compiler = DifferentialEquationCompiler()
        self.differential_equation_evidence = differential_equation_evidence or DifferentialEquationEvidenceResolver()
        self.differential_equation_validator = DifferentialEquationValidator(self.differential_equation_compiler)
        self.graph_algorithm_compiler = GraphAlgorithmCompiler()
        self.graph_algorithm_evidence = graph_algorithm_evidence or GraphAlgorithmEvidenceResolver()
        self.graph_algorithm_validator = GraphAlgorithmValidator(self.graph_algorithm_compiler)
        self.array_algorithm_compiler = ArrayAlgorithmCompiler()
        self.array_algorithm_evidence = array_algorithm_evidence or ArrayAlgorithmEvidenceResolver()
        self.array_algorithm_validator = ArrayAlgorithmValidator(self.array_algorithm_compiler)
        self.composition_compiler = CompositionCompiler()
        self.composition_validator = CompositionValidator()
        self.answer_composer = VisualAnswerComposer()
        self.d3_engine = D3Engine()
        self._visual_intents: dict[str, VisualizationIntentDecision] = {}
        self._pending_clarifications: dict[str, tuple[float, dict[str, str]]] = {}
        self._pending_clarification_context: dict[str, VisualizationRequest] = {}
        self.capability_handlers = {
            "attention": self.generate_attention,
            "protein": self.generate_protein,
            "nucleic_acid": self.generate_nucleic_acid,
            "molecular": self.generate_molecular,
            "thermodynamics": self.generate_thermodynamics,
            "differential_equation": self.generate_differential_equation,
            "graph_algorithm": self.generate_graph_algorithm,
            "array_algorithm": self.generate_array_algorithm,
            "composition": self.generate_composition,
        }

    async def _progress(self, callback: ProgressCallback | None, stage: str, message: str) -> None:
        if callback:
            await callback(stage, message)

    @staticmethod
    def _selection_context(request: VisualizationRequest) -> str:
        """Combine the explicit selection with its surrounding context (e.g. a region's
        extracted markdown table lands in surrounding_context, not selection_text)."""
        snippet_text = "\n\n".join(snippet.text for snippet in request.selection_snippets if snippet.text)
        return "\n\n".join(part for part in (request.selection_text, snippet_text, request.surrounding_context) if part)

    def _d3_metric_clarification(
        self, request: VisualizationRequest, metrics: list[str]
    ) -> VisualizationReadyPayload:
        token = secrets.token_urlsafe(24)
        choices = {
            f"metric_{index}": f"{request.prompt.rstrip()} using the {metric} metric"
            for index, metric in enumerate(metrics)
        }
        self._pending_clarifications[token] = (time.time() + 600, choices)
        self._pending_clarification_context[token] = request
        resolution = VisualizationClarificationPayload(
            resolution_token=token,
            prompt=request.prompt,
            question="Which metric from the selected source should the visualization use?",
            reason="Several columns are equally plausible, so choosing one would change the meaning of the chart.",
            candidates=[VisualizationClarificationCandidate(
                candidate_id=f"metric_{index}", label=metric, description=f"Visualize the selected rows using {metric}."
            ) for index, metric in enumerate(metrics)],
        )
        return VisualizationReadyPayload(
            request_id=request.request_id,
            topic=request.prompt,
            result_kind="clarification_required",
            resolution=resolution,
        )

    def prepare_request(self, request: VisualizationRequest) -> VisualizationRequest:
        pending = self._pending_clarifications.get(request.resolution_token)
        if pending is None:
            return request
        expires_at, choices = pending
        if expires_at < time.time():
            self._pending_clarifications.pop(request.resolution_token, None)
            raise ValueError("Visualization clarification expired; please submit the request again")
        resolved_prompt = choices.get(request.resolution_candidate_id)
        if not resolved_prompt:
            raise ValueError("The selected visualization interpretation is invalid")
        self._pending_clarifications.pop(request.resolution_token, None)
        original = self._pending_clarification_context.pop(request.resolution_token, None)
        update: dict[str, Any] = {
            "prompt": resolved_prompt,
            "resolution_token": "",
            "resolution_candidate_id": "",
        }
        if original is not None:
            update.update({
                "selection_text": original.selection_text,
                "surrounding_context": original.surrounding_context,
                "selection_snippets": original.selection_snippets,
                "selection_image_base64": original.selection_image_base64,
                "active_document_ids": original.active_document_ids,
                "project_context_enabled": original.project_context_enabled,
            })
        return request.model_copy(update=update)

    async def route(self, request: VisualizationRequest) -> Literal["attention", "protein", "nucleic_acid", "molecular", "thermodynamics", "differential_equation", "graph_algorithm", "array_algorithm", "composition", "clarification"]:
        loop = asyncio.get_running_loop()
        context_text = self._selection_context(request)
        capability = await loop.run_in_executor(None, self.agent.route, request.prompt, context_text)
        if capability != "legacy" and not (
            capability == "composition" and not self.composition_compiler.supports(request.prompt)
        ):
            return capability
        intent = await loop.run_in_executor(None, self.agent.resolve_visual_intent, request.prompt, context_text)
        self._visual_intents[request.request_id] = intent
        logger.info(
            "Visualization intent request=%s specificity=%s requirements=%d options=%d",
            request.request_id,
            intent.specificity,
            len(intent.hard_requirements),
            len(intent.ambiguity_options),
        )
        return "clarification" if intent.specificity == "ambiguous" else "composition"

    def generate_clarification(self, request: VisualizationRequest) -> VisualizationReadyPayload:
        intent = self._visual_intents.get(request.request_id) or self.agent.resolve_visual_intent(
            request.prompt, self._selection_context(request)
        )
        token = secrets.token_urlsafe(24)
        choices = {option.option_id: option.resolved_prompt for option in intent.ambiguity_options}
        self._pending_clarifications[token] = (time.time() + 600, choices)
        self._pending_clarification_context[token] = request
        resolution = VisualizationClarificationPayload(
            resolution_token=token,
            prompt=request.prompt,
            question=intent.clarification_question or "What should the visualization focus on?",
            reason=intent.clarification_reason,
            candidates=[VisualizationClarificationCandidate(
                candidate_id=option.option_id,
                label=option.label,
                description=option.description,
            ) for option in intent.ambiguity_options],
        )
        return VisualizationReadyPayload(
            request_id=request.request_id,
            topic=request.prompt,
            result_kind="clarification_required",
            resolution=resolution,
        )

    async def generate_verified(
        self,
        capability: Literal["attention", "protein", "nucleic_acid", "molecular", "thermodynamics", "differential_equation", "graph_algorithm", "array_algorithm", "composition"],
        project_id: str,
        request: VisualizationRequest,
        *,
        progress: ProgressCallback | None = None,
    ) -> VisualizationReadyPayload:
        handler = self.capability_handlers.get(capability)
        if handler is None:
            raise ValueError(f"Unsupported verified visualization capability: {capability}")
        return await handler(project_id, request, progress=progress)

    async def _load_profile_context(self, project_id: str, prompt: str) -> str:
        memory_context = ""
        try:
            memory_context = await StudentMemoryService().query_prior_knowledge(
                prompt or "visual learning preferences", project_id=project_id, mode="profile"
            )
        except Exception:
            logger.warning("Visual lesson profile recall failed for %s", project_id)
        try:
            control = AgentControlService().compose_for_agent(project_id, "visualization")
        except Exception:
            control = ""
        return "\n\n".join(part for part in (memory_context, control) if part)

    async def _profile(self, project_id: str, prompt: str) -> str:
        result = self.profile_loader(project_id, prompt)
        if inspect.isawaitable(result):
            return str(await result)
        return str(result or "")

    async def generate_attention(
        self,
        project_id: str,
        request: VisualizationRequest,
        *,
        progress: ProgressCallback | None = None,
    ) -> VisualizationReadyPayload:
        self.activity.record(project_id, "visual_lesson", "Attention lesson research started", status="running")
        await self._progress(progress, "searching_project", "Searching the selected context and project papers")
        await self._progress(progress, "searching_web", "Researching authoritative external explanations when available")
        bundle = await self.evidence.resolve(project_id, request)
        await self._progress(progress, "resolving_evidence", "Linking claims to project, web, and canonical evidence")

        profile_context = await self._profile(project_id, request.prompt) if request.project_context_enabled else ""
        await self._progress(progress, "planning", "Planning the attention mechanism and teaching sequence")
        loop = asyncio.get_running_loop()
        draft, planner_warnings = await loop.run_in_executor(
            None,
            self.agent.plan_with_review,
            request,
            bundle,
            profile_context,
        )
        await self._progress(progress, "reviewing_plan", "Checking evidence, assumptions, and lesson density")
        await self._progress(progress, "compiling", "Computing and verifying every displayed tensor")
        warnings = [*bundle.warnings, *planner_warnings]
        lesson = self.compiler.build_payload(
            project_id=project_id,
            prompt=request.prompt,
            draft=draft,
            evidence_sources=bundle.sources,
            evidence_claims=bundle.claims,
            warnings=warnings,
        )
        attention_spec = lesson.spec.model_copy(update={"answer_markdown": self.answer_composer.attention(lesson.spec)})
        lesson = lesson.model_copy(update={"spec": attention_spec})

        await self._progress(progress, "saving", "Saving the verified lesson for instant reopening")
        lesson_id = ""
        try:
            lesson_id = self.store.save(lesson.spec)
        except Exception as exc:
            logger.warning("Visual lesson persistence failed for %s: %s", project_id, exc)
            warnings.append("This verified lesson could not be saved and will need to be regenerated after closing Chat.")
            lesson = lesson.model_copy(update={"warnings": warnings})
        self.activity.record(
            project_id,
            "visual_lesson",
            "Attention lesson ready" if lesson_id else "Attention lesson ready but not saved",
            status="ok" if lesson_id else "warning",
            metadata={"lesson_id": lesson_id, "warnings": len(warnings)},
        )
        return VisualizationReadyPayload(
            request_id=request.request_id,
            topic=request.prompt,
            result_kind="lesson",
            lesson_id=lesson_id,
            lesson=lesson,
            answer_markdown=lesson.spec.answer_markdown,
        )

    async def generate_protein(
        self,
        project_id: str,
        request: VisualizationRequest,
        *,
        progress: ProgressCallback | None = None,
    ) -> VisualizationReadyPayload:
        self.activity.record(project_id, "protein_lesson", "Protein structure resolution started", status="running")
        selected_candidate = None
        context_sources = []
        evidence_warnings: list[str] = []
        if request.resolution_token and request.resolution_candidate_id:
            original, context_sources, selected_candidate = self.pending_proteins.consume(
                request.resolution_token, request.resolution_candidate_id
            )
            request = original.model_copy(update={"request_id": request.request_id})
        else:
            await self._progress(progress, "searching_project", "Searching the selected context and project papers")
            context_sources, evidence_warnings = await self.protein_evidence.resolve_context(project_id, request)

        await self._progress(progress, "resolving_identity", "Resolving an exact protein identity from official databases")
        resolution = await self.protein_resolver.resolve(project_id, request, context_sources, selected_candidate)
        if resolution.candidates:
            token = self.pending_proteins.create(request, context_sources, resolution.candidates)
            return VisualizationReadyPayload(
                request_id=request.request_id,
                topic=request.prompt,
                result_kind="resolution_required",
                resolution=ProteinResolutionPayload(
                    resolution_token=token,
                    prompt=request.prompt,
                    candidates=resolution.candidates,
                ),
            )
        if resolution.resolved is None:
            raise ProteinResolutionError("structure_not_found", "No verified protein structure was resolved.")
        resolved = resolution.resolved
        for index, source in enumerate(source for source in resolved.sources if source.origin in {"selection", "project", "web"} and source.excerpt):
            anchor = source.anchor or source.excerpt[:180]
            resolved.claims.append(EvidenceClaim(
                claim_id=f"protein-context-{index}",
                text=f"Retrieved source context: {anchor}",
                claim_type="source_fact",
                support_level="direct",
                source_ids=[source.source_id],
            ))
        await self._progress(progress, "fetching_metadata", "Reading chains, ligands, method, coverage, and confidence")
        await self._progress(progress, "fetching_structure", "Caching the official molecular coordinates")
        await self._progress(progress, "mapping_features", "Mapping verified chains, ligands, and requested residues")

        profile = await self._profile(project_id, request.prompt) if request.project_context_enabled else ""
        await self._progress(progress, "planning", "Planning the structure lesson from verified features")
        loop = asyncio.get_running_loop()
        draft, planner_warnings = await loop.run_in_executor(
            None, self.protein_agent.plan_with_review, request, resolved, profile
        )
        await self._progress(progress, "reviewing_plan", "Checking structure provenance and feature grounding")
        feature_ids = {feature.feature_id for feature in resolved.features}
        selected_ids = [feature_id for feature_id in draft.feature_ids if feature_id in feature_ids]
        color_scheme = draft.initial_color_scheme
        if color_scheme == "confidence" and resolved.structure.confidence_mode != "plddt":
            color_scheme = "chain"
        teaching_steps = draft.teaching_steps if len(draft.teaching_steps) == 5 else self.protein_agent.fallback(resolved).teaching_steps
        timeline_definitions = [
            ("identity", "Confirm identity"),
            ("fold", "Read the overall fold"),
            ("chains", "Inspect chains and domains"),
            ("features", "Focus ligands and residues"),
            ("evidence", "Check the evidence"),
        ]
        timeline = [
            TimelineStep(
                step_id=step_id,
                label=label,
                explanation=teaching_steps[index],
                active_panel_ids=[step_id],
                claim_ids=[claim.claim_id for claim in resolved.claims],
            )
            for index, (step_id, label) in enumerate(timeline_definitions)
        ]
        spec = ProteinLessonSpec(
            project_id=project_id,
            prompt=request.prompt,
            title=draft.title or f"Structure of {resolved.identity.protein_name}",
            interpretation=draft.interpretation,
            identity=resolved.identity,
            structure=resolved.structure,
            features=resolved.features,
            view=ProteinViewSpec(
                representation=draft.initial_representation,
                color_scheme=color_scheme,
                visible_feature_ids=selected_ids[:8],
            ),
            assumptions=draft.assumptions,
            evidence_sources=resolved.sources,
            evidence_claims=resolved.claims,
            timeline=timeline,
            created_at=time.time(),
        )
        spec = spec.model_copy(update={"answer_markdown": self.answer_composer.protein(spec)})
        await self._progress(progress, "validating_structure", "Validating the coordinate asset and every interactive selector")
        self.protein_validator.validate(spec)
        warnings = [*evidence_warnings, *resolved.warnings, *planner_warnings]
        await self._progress(progress, "saving", "Saving the protein lesson and coordinate asset")
        lesson_id = self.store.save(spec)
        payload = ProteinLessonPayload(spec=spec, warnings=warnings)
        self.activity.record(
            project_id,
            "protein_lesson",
            "Protein Laboratory ready",
            status="warning" if warnings else "ok",
            metadata={"lesson_id": lesson_id, "structure_id": spec.structure.structure_id, "source": spec.structure.source},
        )
        return VisualizationReadyPayload(
            request_id=request.request_id,
            topic=request.prompt,
            result_kind="lesson",
            lesson_id=lesson_id,
            lesson=payload,
            answer_markdown=spec.answer_markdown,
        )

    async def generate_molecular(
        self,
        project_id: str,
        request: VisualizationRequest,
        *,
        progress: ProgressCallback | None = None,
    ) -> VisualizationReadyPayload:
        if request.resolution_token and request.resolution_candidate_id:
            original, sources, claims, candidate = self.pending_molecules.consume(
                request.resolution_token, request.resolution_candidate_id
            )
            original = original.model_copy(update={"request_id": request.request_id})
            if candidate.candidate_id == "protein":
                return await self.generate_protein(project_id, original, progress=progress)
            return await self._generate_nucleic_resolved(
                project_id,
                original,
                sources,
                claims,
                scope=candidate.candidate_id,
                progress=progress,
            )

        match = PDB_RE.search(f"{request.prompt} {request.selection_text}")
        if not match:
            raise NucleicResolutionError("identifier_not_found", "An exact PDB identifier is required for molecular structure routing.")
        await self._progress(progress, "resolving_molecular_identity", "Reading official PDB polymer types")
        has_protein, has_nucleic, _, _ = await self.nucleic_resolver.classify_pdb(match.group(1))
        if has_protein and not has_nucleic:
            return await self.generate_protein(project_id, request, progress=progress)
        sources, claims, warnings = await self.nucleic_evidence.resolve_context(project_id, request)
        if has_nucleic and not has_protein:
            return await self._generate_nucleic_resolved(project_id, request, sources, claims, progress=progress, initial_warnings=warnings)
        if not has_nucleic and not has_protein:
            raise NucleicResolutionError("unsupported_biomolecule", "The PDB entry contains no supported protein, DNA, or RNA polymer.")
        pdb_id = match.group(1).upper()
        candidates = [
            MolecularResolutionCandidate(candidate_id="protein", label="Protein component", description="Focus the protein polymers and their verified features.", pdb_id=pdb_id),
            MolecularResolutionCandidate(candidate_id="nucleic_acid", label="DNA/RNA component", description="Focus the nucleic-acid polymers and strand identities.", pdb_id=pdb_id),
            MolecularResolutionCandidate(candidate_id="whole_assembly", label="Whole assembly", description="Show the complete protein–nucleic-acid assembly with component disclosure.", pdb_id=pdb_id),
        ]
        token = self.pending_molecules.create(request, sources, claims, candidates)
        return VisualizationReadyPayload(
            request_id=request.request_id,
            topic=request.prompt,
            result_kind="resolution_required",
            resolution=MolecularResolutionPayload(resolution_token=token, prompt=request.prompt, candidates=candidates),
        )

    async def generate_nucleic_acid(
        self,
        project_id: str,
        request: VisualizationRequest,
        *,
        progress: ProgressCallback | None = None,
    ) -> VisualizationReadyPayload:
        await self._progress(progress, "researching_evidence", "Resolving project, image, web, and canonical evidence")
        sources, claims, warnings = await self.nucleic_evidence.resolve_context(project_id, request)
        return await self._generate_nucleic_resolved(
            project_id, request, sources, claims, progress=progress, initial_warnings=warnings
        )

    async def _generate_nucleic_resolved(
        self,
        project_id: str,
        request: VisualizationRequest,
        sources: list,
        claims: list[EvidenceClaim],
        *,
        scope: str = "nucleic_acid",
        progress: ProgressCallback | None = None,
        initial_warnings: list[str] | None = None,
    ) -> VisualizationReadyPayload:
        self.activity.record(project_id, "nucleic_visualization", "Nucleic-acid visualization started", status="running")
        await self._progress(progress, "validating_sequence", "Validating nucleic-acid symbols and composition")
        await self._progress(progress, "resolving_molecular_identity", "Resolving official structure metadata when requested")
        resolved = await self.nucleic_resolver.resolve(project_id, request, sources, claims, scope=scope)
        await self._progress(progress, "planning", "Selecting the prompt-matched visual composition")
        # Explicit identifiers and canonical nucleobases already resolve to one
        # scientifically valid composition. An LLM planning/critic fan-out adds
        # latency but no information in these cases.
        if resolved.structure or resolved.intent.focus_base:
            logger.info(
                "Nucleic composition resolved deterministically request=%s structure=%s base=%s",
                request.request_id,
                bool(resolved.structure),
                resolved.intent.focus_base or "none",
            )
            draft = self.nucleic_agent.fallback(request, resolved)
            planner_warnings: list[str] = []
        else:
            loop = asyncio.get_running_loop()
            planner_future = loop.run_in_executor(None, self.nucleic_agent.plan_with_review, request, resolved)
            try:
                draft, planner_warnings = await asyncio.wait_for(
                    planner_future, timeout=NUCLEIC_PLANNER_DEADLINE_SECONDS
                )
            except TimeoutError:
                logger.warning(
                    "Nucleic visual planner exceeded %.1fs; deterministic fallback request=%s",
                    NUCLEIC_PLANNER_DEADLINE_SECONDS,
                    request.request_id,
                )
                await self._progress(
                    progress,
                    "planner_fallback",
                    "Composition planner exceeded its deadline; using the deterministic prompt-matched view",
                )
                draft = self.nucleic_agent.fallback(request, resolved)
                planner_warnings = [
                    "Visual composition planning exceeded its 12-second deadline; the deterministic prompt-matched composition was used."
                ]
        await self._progress(progress, "reviewing_plan", "Checking prompt relevance, callout density, and evidence links")
        feature_ids = {feature.feature_id for feature in resolved.features}
        visible = [feature_id for feature_id in draft.visible_feature_ids if feature_id in feature_ids][:8]
        comparisons = {
            "dna_rna": ["dna", "rna"],
            "dna_forms": ["a_dna", "b_dna", "z_dna"],
        }.get(resolved.intent.molecule, [])
        if resolved.nucleobase_molecule:
            relevant_claim_ids = {"nucleobase-structure", "nucleobase-representation", "nucleobase-role"}
        elif resolved.intent.focus_base:
            relevant_claim_ids = {"nucleic-pairing", "nucleobase-role"}
        else:
            relevant_claim_ids = {
                claim_id
                for feature in resolved.features
                for claim_id in feature.claim_ids
            }
        relevant_claims = [claim for claim in resolved.claims if claim.claim_id in relevant_claim_ids]
        relevant_source_ids = {source_id for claim in relevant_claims for source_id in claim.source_ids}
        relevant_sources = [source for source in resolved.sources if source.source_id in relevant_source_ids]
        spec = NucleicAcidSpec(
            project_id=project_id,
            prompt=request.prompt,
            mode=resolved.intent.mode,
            molecule=resolved.intent.molecule,
            sequence=resolved.intent.sequence,
            complement=resolved.intent.complement,
            focus_base=resolved.intent.focus_base,
            nucleobase_molecule=resolved.nucleobase_molecule,
            sequence_is_illustrative=resolved.intent.sequence_is_illustrative,
            forms=resolved.intent.forms,
            structure=resolved.structure,
            features=resolved.features,
            composition=NucleicComposition(
                primary_view=draft.primary_view,
                visible_feature_ids=visible,
                caption=draft.caption,
                comparison_items=comparisons,
            ),
            assumptions=resolved.intent.assumptions,
            evidence_sources=relevant_sources,
            evidence_claims=relevant_claims,
            created_at=time.time(),
        )
        spec = spec.model_copy(update={"answer_markdown": self.answer_composer.nucleic(spec)})
        await self._progress(progress, "compiling_geometry", "Compiling deterministic helix geometry")
        self.nucleic_validator.validate(spec)
        compiled = self.nucleic_compiler.compile_spec(spec)
        warnings = [*(initial_warnings or []), *resolved.warnings, *planner_warnings]
        await self._progress(progress, "saving", "Saving the visualization and any official coordinate asset")
        lesson_id = ""
        try:
            lesson_id = self.store.save(spec)
        except Exception as exc:
            if spec.structure:
                raise
            logger.warning("Nucleic visualization persistence failed for %s: %s", project_id, exc)
            warnings.append("This verified visualization could not be saved and must be regenerated after closing Chat.")
        payload = NucleicAcidPayload(spec=spec, compiled=compiled, warnings=warnings)
        self.activity.record(
            project_id,
            "nucleic_visualization",
            "Nucleic-acid visualization ready" if lesson_id else "Nucleic-acid visualization ready but not saved",
            status="warning" if warnings or not lesson_id else "ok",
            metadata={"lesson_id": lesson_id, "mode": spec.mode, "molecule": spec.molecule},
        )
        return VisualizationReadyPayload(
            request_id=request.request_id,
            topic=request.prompt,
            result_kind="lesson",
            lesson_id=lesson_id,
            lesson=payload,
            answer_markdown=spec.answer_markdown,
        )

    async def generate_thermodynamics(
        self,
        project_id: str,
        request: VisualizationRequest,
        *,
        progress: ProgressCallback | None = None,
    ) -> VisualizationReadyPayload:
        self.activity.record(project_id, "thermodynamics_visualization", "Piston visualization started", status="running")
        await self._progress(progress, "resolving_evidence", "Resolving canonical thermodynamics evidence")
        sources, claims, evidence_warnings = await self.thermodynamics_evidence.resolve(project_id, request)
        await self._progress(progress, "parsing_inputs", "Resolving the gas state and requested process")
        inputs, primary_process, initial_sample_index, input_warnings = self.thermodynamics_compiler.parse_prompt(request.prompt)
        spec = ThermodynamicsSpec(
            project_id=project_id,
            prompt=request.prompt,
            primary_process=primary_process,
            initial_sample_index=initial_sample_index,
            inputs=inputs,
            assumptions=[
                "The gas is ideal, spatially uniform, and in equilibrium at every displayed state.",
                "Processes are quasistatic; the adiabatic branch is reversible and uses a constant heat-capacity ratio.",
                "Positive W_by means work done by the gas, so the first-law convention is ΔU = Q − W_by.",
                "Particle positions and speeds are qualitative cues, not molecular-dynamics trajectories.",
            ],
            evidence_sources=sources,
            evidence_claims=claims,
            created_at=time.time(),
        )
        await self._progress(progress, "compiling", "Computing all four verified thermodynamic process branches")
        compiled = self.thermodynamics_compiler.compile_spec(spec)
        spec = spec.model_copy(update={"answer_markdown": self.answer_composer.thermodynamics(spec, compiled)})
        await self._progress(progress, "validating", "Checking PV = nRT, process invariants, and the first-law balance")
        self.thermodynamics_validator.validate(spec)
        warnings = [*evidence_warnings, *input_warnings]
        await self._progress(progress, "saving", "Saving the piston visualization for instant reopening")
        lesson_id = ""
        try:
            lesson_id = self.store.save(spec)
        except Exception as exc:
            logger.warning("Thermodynamics visualization persistence failed for %s: %s", project_id, exc)
            warnings.append("This verified visualization could not be saved and must be regenerated after closing Chat.")
        payload = ThermodynamicsPayload(spec=spec, compiled=compiled, warnings=warnings)
        self.activity.record(
            project_id,
            "thermodynamics_visualization",
            "Piston visualization ready" if lesson_id else "Piston visualization ready but not saved",
            status="warning" if warnings or not lesson_id else "ok",
            metadata={"lesson_id": lesson_id, "process": primary_process},
        )
        return VisualizationReadyPayload(
            request_id=request.request_id,
            topic=request.prompt,
            result_kind="lesson",
            lesson_id=lesson_id,
            lesson=payload,
            answer_markdown=spec.answer_markdown,
        )

    async def generate_differential_equation(
        self,
        project_id: str,
        request: VisualizationRequest,
        *,
        progress: ProgressCallback | None = None,
    ) -> VisualizationReadyPayload:
        self.activity.record(project_id, "differential_equation_visualization", "Equation visualization started", status="running")
        await self._progress(progress, "interpreting_equation", "Interpreting the equation and initial conditions")
        parsed, input_warnings = self.differential_equation_compiler.parse_prompt(request.prompt)
        await self._progress(progress, "resolving_evidence", "Resolving the mathematical model definition")
        sources, claims, evidence_warnings = await self.differential_equation_evidence.resolve(project_id, request, parsed.family)
        spec = parsed.model_copy(update={
            "project_id": project_id,
            "evidence_sources": sources,
            "evidence_claims": claims,
            "created_at": time.time(),
        })
        await self._progress(progress, "compiling", "Computing the solution, field, and notable states")
        compiled = self.differential_equation_compiler.compile_spec(spec)
        spec = spec.model_copy(update={"answer_markdown": self.answer_composer.differential_equation(spec, compiled)})
        await self._progress(progress, "validating", "Checking initial conditions and differential-equation residuals")
        self.differential_equation_validator.validate(spec)
        warnings = [*evidence_warnings, *input_warnings]
        await self._progress(progress, "saving", "Saving the interactive equation visualization")
        lesson_id = ""
        try:
            lesson_id = self.store.save(spec)
        except Exception as exc:
            logger.warning("Differential-equation visualization persistence failed for %s: %s", project_id, exc)
            warnings.append("This visualization could not be saved and must be regenerated after closing Chat.")
        payload = DifferentialEquationPayload(spec=spec, compiled=compiled, warnings=warnings)
        self.activity.record(
            project_id,
            "differential_equation_visualization",
            "Equation visualization ready" if lesson_id else "Equation visualization ready but not saved",
            status="warning" if warnings or not lesson_id else "ok",
            metadata={"lesson_id": lesson_id, "family": spec.family},
        )
        return VisualizationReadyPayload(
            request_id=request.request_id,
            topic=request.prompt,
            result_kind="lesson",
            lesson_id=lesson_id,
            lesson=payload,
            answer_markdown=spec.answer_markdown,
        )

    async def generate_graph_algorithm(
        self,
        project_id: str,
        request: VisualizationRequest,
        *,
        progress: ProgressCallback | None = None,
    ) -> VisualizationReadyPayload:
        self.activity.record(project_id, "graph_algorithm_visualization", "Graph search visualization started", status="running")
        await self._progress(progress, "parsing_graph", "Resolving the graph, endpoints, and search algorithm")
        parsed, parse_warnings = self.graph_algorithm_compiler.parse_prompt(request.prompt)
        sources, claims = await self.graph_algorithm_evidence.resolve()
        spec = parsed.model_copy(update={"project_id": project_id, "evidence_sources": sources, "evidence_claims": claims, "created_at": time.time()})
        await self._progress(progress, "compiling", "Precomputing every algorithm and endpoint combination")
        compiled = self.graph_algorithm_compiler.compile_spec(spec)
        spec = spec.model_copy(update={"answer_markdown": self.answer_composer.graph_algorithm(spec, compiled)})
        await self._progress(progress, "validating", "Checking paths, costs, and A* optimality")
        self.graph_algorithm_validator.validate(spec)
        await self._progress(progress, "saving", "Saving the interactive graph visualization")
        lesson_id = ""
        warnings = list(parse_warnings)
        try:
            lesson_id = self.store.save(spec)
        except Exception as exc:
            logger.warning("Graph visualization persistence failed for %s: %s", project_id, exc)
            warnings.append("This visualization could not be saved and must be regenerated after closing Chat.")
        payload = GraphAlgorithmPayload(spec=spec, compiled=compiled, warnings=warnings)
        self.activity.record(project_id, "graph_algorithm_visualization", "Graph search visualization ready" if lesson_id else "Graph search visualization ready but not saved", status="warning" if warnings or not lesson_id else "ok", metadata={"lesson_id": lesson_id, "algorithm": spec.primary_algorithm})
        return VisualizationReadyPayload(request_id=request.request_id, topic=request.prompt, result_kind="lesson", lesson_id=lesson_id, lesson=payload, answer_markdown=spec.answer_markdown)

    async def generate_array_algorithm(self, project_id: str, request: VisualizationRequest, *, progress: ProgressCallback | None = None) -> VisualizationReadyPayload:
        self.activity.record(project_id, "array_algorithm_visualization", "Array algorithm visualization started", status="running")
        await self._progress(progress, "parsing_input", "Resolving the array, target, and algorithm")
        parsed, parse_warnings = self.array_algorithm_compiler.parse_prompt(request.prompt)
        sources, claims = await self.array_algorithm_evidence.resolve()
        spec = parsed.model_copy(update={"project_id": project_id, "evidence_sources": sources, "evidence_claims": claims, "created_at": time.time()})
        await self._progress(progress, "compiling", "Recording every comparison, movement, and result")
        compiled = self.array_algorithm_compiler.compile_spec(spec)
        spec = spec.model_copy(update={"answer_markdown": self.answer_composer.array_algorithm(spec, compiled)})
        await self._progress(progress, "validating", "Checking ordering, value preservation, and search results")
        self.array_algorithm_validator.validate(spec)
        await self._progress(progress, "saving", "Saving the interactive algorithm visualization")
        lesson_id = ""
        warnings = list(parse_warnings)
        try:
            lesson_id = self.store.save(spec)
        except Exception as exc:
            logger.warning("Array visualization persistence failed for %s: %s", project_id, exc)
            warnings.append("This visualization could not be saved and must be regenerated after closing Chat.")
        payload = ArrayAlgorithmPayload(spec=spec, compiled=compiled, warnings=warnings)
        self.activity.record(project_id, "array_algorithm_visualization", "Array algorithm visualization ready" if lesson_id else "Array algorithm visualization ready but not saved", status="warning" if warnings or not lesson_id else "ok", metadata={"lesson_id": lesson_id, "algorithm": spec.primary_algorithm})
        return VisualizationReadyPayload(request_id=request.request_id, topic=request.prompt, result_kind="lesson", lesson_id=lesson_id, lesson=payload, answer_markdown=spec.answer_markdown)

    async def generate_composition(self, project_id: str, request: VisualizationRequest, *, progress: ProgressCallback | None = None) -> VisualizationReadyPayload:
        self.activity.record(project_id, "composition_visualization", "Scientific composition started", status="running")
        await self._progress(progress, "resolving_composition", "Resolving the shared scientific composition")
        loop = asyncio.get_running_loop()
        started = time.perf_counter()
        planner_warnings: list[str] = []
        context_text = self._selection_context(request)
        selected_source = bool(context_text or request.selection_image_base64)
        wants_d3_transform = selected_source and _requests_d3_transform(request.prompt)
        if wants_d3_transform:
            await self._progress(progress, "grounding_chart", "Selecting a chart and transcribing the selected data")
            chunks = [{"source": "selected source", "text": context_text}] if context_text else []
            try:
                visual, answer_markdown = await loop.run_in_executor(
                    None,
                    self.d3_engine.transform_selected,
                    request.prompt,
                    chunks,
                    request.familiarity,
                    request.selection_image_base64,
                )
            except D3MetricClarificationError as exc:
                logger.info(
                    "D3 selected transform request=%s requires_metric_clarification candidates=%s",
                    request.request_id,
                    exc.metrics,
                )
                return self._d3_metric_clarification(request, exc.metrics)
            logger.info(
                "Composition boundary request=%s selected_transform=true template=%s elapsed_ms=%.1f",
                request.request_id,
                visual.template_id,
                (time.perf_counter() - started) * 1000,
            )
            return VisualizationReadyPayload(
                request_id=request.request_id,
                topic=request.prompt,
                result_kind="legacy",
                visual=visual.model_dump(mode="json"),
                answer_markdown=answer_markdown,
            )
        deterministic_chart_request = self.composition_compiler.supports(request.prompt)
        wants_grounded_chart = bool(context_text or request.selection_image_base64) and (
            deterministic_chart_request
            or any(term in request.prompt.lower() for term in _GENERIC_CHART_TERMS)
        )
        extracted = None
        if wants_grounded_chart:
            await self._progress(progress, "grounding_chart", "Reading the dataset from your selected context")
            extracted = await loop.run_in_executor(
                None, self.agent.extract_chart_dataset, request.prompt, context_text, request.selection_image_base64
            )
            if not (extracted.has_data and extracted.rows):
                extracted = None
        if deterministic_chart_request or extracted is not None:
            payload = await loop.run_in_executor(None, self.composition_compiler.build, project_id, request.prompt, extracted)
            logger.info(
                "Composition pipeline request=%s deterministic=true grounded=%s agent_calls=%d compile_ms=%.1f",
                request.request_id, extracted is not None, 1 if wants_grounded_chart else 0, (time.perf_counter()-started)*1000,
            )
        else:
            intent = self._visual_intents.pop(request.request_id, None)
            if intent is None:
                intent = await loop.run_in_executor(None, self.agent.resolve_visual_intent, request.prompt, context_text)
            if intent.specificity == "ambiguous" and intent.ambiguity_options:
                raise ValueError("This visualization request requires clarification before compilation")
            await self._progress(progress, "planning", "Composing coordinated visual facets")
            plan = await loop.run_in_executor(None, self.agent.plan_semantic_composition, request.prompt, intent)
            await self._progress(progress, "reviewing_plan", "Checking exact commands, visual coverage, and diagram consistency")
            payload = await loop.run_in_executor(None, self.composition_compiler.build_semantic, project_id, request.prompt, intent, plan)
            logger.info("Composition pipeline request=%s deterministic=false semantic_facets=%d compile_ms=%.1f", request.request_id, len(plan.facets), (time.perf_counter()-started)*1000)
        if planner_warnings:
            payload = payload.model_copy(update={"warnings": [*payload.warnings, *planner_warnings]})
        factual_request = any(term in request.prompt.lower() for term in ("real-world", "real world", "application", "astronomy", "where does", "where do", "occurs", "used in", "examples in nature"))
        if factual_request:
            await self._progress(progress, "searching_web", "Researching the requested factual applications")
            try:
                research_plan = await loop.run_in_executor(None, self.net_research_agent.plan, request.prompt, "Scientific visualization factual context")
                queries = research_plan.sub_queries or [SubQuery(entity_label=payload.spec.title, search_query=request.prompt)]
                logger.info("Composition research request=%s subagents=%d", request.request_id, len(queries))
                findings = await asyncio.gather(*(self.net_research_agent.research_subquery(query, self.wiki_agent.search_tavily) for query in queries))
                summaries = "\n\n".join(f"**{finding.entity_label}:** {finding.summary}" for finding in findings)
                provenance = payload.spec.provenance.model_copy(update={"research_used": True, "evidence_claim_ids": [query.entity_label for query in queries]})
                spec = payload.spec.model_copy(update={"answer_markdown": f"{payload.spec.answer_markdown}\n\n{summaries}", "provenance": provenance})
                payload = payload.model_copy(update={"spec": spec})
            except Exception as exc:
                logger.warning("Composition factual research failed request=%s error=%s", request.request_id, exc)
                payload = payload.model_copy(update={"warnings": [*payload.warnings, "Requested factual context could not be researched; the verified mathematical visualization remains available."]})
        await self._progress(progress, "validating", "Validating operators, bindings, expressions, data, and budgets")
        self.composition_validator.validate(payload.spec)
        await self._progress(progress, "saving", "Saving the composition for deterministic reopening")
        lesson_id = ""
        try:
            lesson_id = self.store.save(payload.spec)
            checkpoint = self.store.load_checkpoint(project_id, lesson_id)
            payload = payload.model_copy(update={"checkpoint": checkpoint})
        except Exception as exc:
            logger.warning("Composition persistence failed request=%s error=%s", request.request_id, exc)
            payload = payload.model_copy(update={"warnings": [*payload.warnings, "The verified composition is available in memory but could not be saved."]})
        self.activity.record(project_id, "composition_visualization", "Scientific composition ready", status="ok" if lesson_id else "warning", metadata={"lesson_id": lesson_id})
        return VisualizationReadyPayload(request_id=request.request_id, topic=request.prompt, result_kind="lesson", lesson_id=lesson_id, lesson=payload, answer_markdown=payload.spec.answer_markdown)

    def save_checkpoint(self, project_id: str, lesson_id: str, update: CheckpointUpdate) -> RuntimeCheckpoint:
        spec = self.store.load(project_id, lesson_id)
        if not isinstance(spec, CompositionSpec):
            raise ValueError("Runtime checkpoints are supported only for compositions")
        self.composition_validator.validate_checkpoint(spec, update.parameter_values)
        return self.store.save_checkpoint(project_id, lesson_id, update)

    def load_payload(self, project_id: str, lesson_id: str) -> LessonPayload:
        spec = self.store.load(project_id, lesson_id)
        if isinstance(spec, ProteinLessonSpec):
            self.protein_validator.validate(spec)
            return ProteinLessonPayload(spec=spec, warnings=[])
        if isinstance(spec, NucleicAcidSpec):
            self.nucleic_validator.validate(spec)
            return NucleicAcidPayload(spec=spec, compiled=self.nucleic_compiler.compile_spec(spec), warnings=[])
        if isinstance(spec, ThermodynamicsSpec):
            self.thermodynamics_validator.validate(spec)
            return ThermodynamicsPayload(spec=spec, compiled=self.thermodynamics_compiler.compile_spec(spec), warnings=[])
        if isinstance(spec, DifferentialEquationSpec):
            self.differential_equation_validator.validate(spec)
            return DifferentialEquationPayload(spec=spec, compiled=self.differential_equation_compiler.compile_spec(spec), warnings=[])
        if isinstance(spec, GraphAlgorithmSpec):
            self.graph_algorithm_validator.validate(spec)
            return GraphAlgorithmPayload(spec=spec, compiled=self.graph_algorithm_compiler.compile_spec(spec), warnings=[])
        if isinstance(spec, ArrayAlgorithmSpec):
            self.array_algorithm_validator.validate(spec)
            return ArrayAlgorithmPayload(spec=spec, compiled=self.array_algorithm_compiler.compile_spec(spec), warnings=[])
        if isinstance(spec, CompositionSpec):
            self.composition_validator.validate(spec)
            return CompositionPayload(spec=spec, checkpoint=self.store.load_checkpoint(project_id, lesson_id), warnings=[])
        if isinstance(spec, VisualLessonSpec):
            compiled = self.compiler.compile_spec(spec)
            return VisualLessonPayload(spec=spec, compiled=compiled, warnings=[])
        raise ValueError("Unsupported visual lesson capability")
