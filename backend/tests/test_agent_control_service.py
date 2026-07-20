from app.services.agent_control import AgentControlService


def test_manual_profile_override_beats_inferred_profile(tmp_path):
    service = AgentControlService(root=str(tmp_path))

    service.update_profile("p1", scope="student", text="Student prefers proofs first.", source="inferred")
    service.update_profile("p1", scope="student", text="Student wants mechanisms before examples.", source="manual")
    service.update_profile("p1", scope="student", text="Student prefers analogy first.", source="inferred")

    profile = service.get_profile("p1")

    assert profile["student"]["manual_text"] == "Student wants mechanisms before examples."
    assert profile["student"]["inferred_text"] == "Student prefers analogy first."
    preview = service.preview("p1", agent_id="tutor")
    layer_names = [layer["name"] for layer in preview["layers"]]
    assert "Base Contract" in layer_names
    assert "Student Profile" in layer_names
    assert "Student wants mechanisms before examples." in preview["composed_prompt"]
    assert "Student prefers analogy first." not in preview["composed_prompt"]


def test_skill_update_reset_and_evolution_history(tmp_path):
    service = AgentControlService(root=str(tmp_path))

    service.update_skill("p1", "tutor", "Start with formal mechanism.")
    service.record_evolution("p1", "persona_update", "Persona engine updated from Commit.", {"source": "commit"})

    assert service.get_skills("p1")["skills"]["tutor"]["manual_text"] == "Start with formal mechanism."
    assert service.get_evolution("p1")[0]["message"] == "Persona engine updated from Commit."

    service.reset("p1", scope="skills")

    assert service.get_skills("p1")["skills"]["tutor"]["manual_text"] == ""

