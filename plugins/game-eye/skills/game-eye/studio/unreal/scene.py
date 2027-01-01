"""Editor commandlet for UE projects without a native Game Eye module."""
import json
import os
import unreal


def vector(v):
    return [v.x, v.y, v.z]


def prop(obj, name, default=None):
    try:
        return obj.get_editor_property(name)
    except Exception:
        return default


def path(obj):
    return obj.get_path_name() if obj else ""


def component_data(c):
    item = {"name": c.get_name(), "class": c.get_class().get_name(), "active": c.is_active()}
    if isinstance(c, unreal.StaticMeshComponent):
        mesh = c.get_editor_property("static_mesh")
        item["mesh"] = path(mesh)
        if mesh:
            item["lods"] = mesh.get_num_lods()
            item["triangles"] = mesh.get_num_triangles(0) if item["lods"] else 0
            item["nanite"] = mesh.has_valid_nanite_data()
            if isinstance(c, unreal.InstancedStaticMeshComponent):
                item["instances"] = c.get_instance_count()
    if isinstance(c, unreal.MeshComponent):
        item["materials"] = []
        for index in range(c.get_num_materials()):
            material = c.get_material(index)
            if not material:
                item["materials"].append(None)
                continue
            base = material.get_base_material()
            item["materials"].append({
                "asset": path(material), "base": path(base),
                "twoSided": prop(base, "two_sided"), "blend": str(prop(base, "blend_mode"))
            })
    if isinstance(c, unreal.PrimitiveComponent):
        item["collision"] = str(c.get_collision_enabled())
        item["profile"] = str(c.get_collision_profile_name())
        item["simulating"] = c.is_simulating_physics()
        item["visible"] = c.is_visible()
    if isinstance(c, unreal.LightComponentBase):
        item["intensity"] = prop(c, "intensity")
        item["shadows"] = prop(c, "cast_shadows")
    if isinstance(c, unreal.SkeletalMeshComponent):
        item["skeleton"] = path(prop(c, "skeletal_mesh_asset"))
        item["animation"] = path(prop(c, "anim_class"))
        item["animationMode"] = str(prop(c, "animation_mode"))
        item["animationRate"] = prop(c, "global_anim_rate_scale")
    if item["class"] == "NiagaraComponent":
        item["effect"] = path(prop(c, "asset"))
    if "ControlRig" in item["class"]:
        item["rig"] = path(prop(c, "control_rig_class"))
    if "Landscape" in item["class"]:
        item["quads"] = prop(c, "component_size_quads")
    return item


def actor_data(a):
    center, extent = a.get_actor_bounds(False)
    return {
        "id": a.get_path_name(), "name": a.get_actor_label(), "class": a.get_class().get_name(),
        "position": vector(a.get_actor_location()), "center": vector(center),
        "size": [2*x for x in vector(extent)], "collision": a.get_actor_enable_collision(),
        "hidden": a.is_hidden_ed(), "classPath": path(a.get_class()),
        "parent": path(a.get_attach_parent_actor()), "level": path(a.get_level()),
        "components": [component_data(c) for c in a.get_components_by_class(unreal.ActorComponent)]
    }


def capture():
    target = os.environ["GAME_EYE_MAP"]
    if not unreal.get_editor_subsystem(unreal.LevelEditorSubsystem).load_level(target):
        raise RuntimeError("Could not open requested map")
    world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
    actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem).get_all_level_actors()
    unavailable = object()
    partition = prop(world.get_world_settings(), "world_partition", unavailable)
    levels = prop(world, "streaming_levels", None)
    streaming = []
    for level in levels or []:
        if level:
            streaming.append({"asset": level.get_world_asset_package_name(),
                              "loaded": level.is_level_loaded(), "visible": level.is_level_visible()})
    return {
        "engine": "Unreal", "version": unreal.SystemLibrary.get_engine_version(),
        "map": world.get_name(), "mode": "Editor", "units": "cm",
        "actors": [actor_data(a) for a in actors[:25000]],
        "partitioned": None if partition is unavailable else bool(partition),
        "streaming": streaming, "streamingReadable": levels is not None,
        "truncated": len(actors) > 25000, "frames": []
    }


report = capture()
with open(os.environ["GAME_EYE_OUTPUT"], "x", encoding="utf-8") as stream:
    json.dump(report, stream, allow_nan=False)
