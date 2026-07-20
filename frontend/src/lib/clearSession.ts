import { useProjectStore } from "../store/projectStore"
import { useGraphStore } from "../store/graphStore"
import { useInteractionStore } from "../store/interactionStore"

/**
 * Full session teardown -> backend (chunks, graph, journal, annotations, uploaded
 * file) and frontend (Zustand stores + the localStorage they mirror). A session
 * is exactly one input document, so "Clear" means starting over with nothing.
 */
export async function clearSessionEverywhere(projectId: string | null, documentId?: string | null): Promise<void> {
  await fetch("/session/clear", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project_id: projectId ?? "", document_id: documentId ?? "" }),
  })
  localStorage.removeItem("studybuddy_session")
  useProjectStore.getState().reset()
  useGraphStore.getState().reset()
  useInteractionStore.getState().resetDocument()
}
